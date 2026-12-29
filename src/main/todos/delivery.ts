import type { Agent, ChatWait, Todo } from '../../shared/types'
import { STALE_MS } from '../agents/registry'
import type { HookMsg } from '../hooks/server'
import { statusFromHook } from '../hooks/status'
import type { AgentEvent } from '../../shared/types'
import { fromOwner } from '../bulletin/track'
import { kitchenLine } from '../../shared/user-text'
import { EMPTY, LEFT, press, wrote, type Box } from './draft'
import type { TodoRecord } from './store'

export interface DeliveryDeps {
  registry: { get(id: string): Agent | undefined; holder(id: string): Agent | undefined; all(): Agent[] }
  write(sessionId: string, text: string): boolean
  owns(sessionId: string): boolean
  cols?(sessionId: string): number // the terminal's width
  approvalStands(todo: Todo, chef: Agent): boolean // false: what was approved is gone, so nothing is typed
  append(record: TodoRecord): void
  load(): Todo[] // owner to-dos folded from the file
  onChange?(): void
}

/** A text for the chef that holds `session`. */
export interface Message {
  session?: string
  text: string
  stands?(): boolean // asked before the text and before its Enter; false: it is dropped
  done(delivered: boolean): void // once: typed and sent, or it never will be
}

const ENTER_MS = 150
const AFTER_MS = 50 // the owner's next key must not reach Claude in one piece with the Enter
const REST_MS = 1000 // after a stop: Claude, or another Stop hook, may still be busy
const KEY_MS = 20 // nor their keys with each other: that would be read as a paste

// Strip every control char so an owner note can never add an Enter press (or an escape) to what is typed.
const clean = (s: string): string => s.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').trim()

export class Delivery {
  private queued = new Map<string, Message>() // to-do id, or what the sender calls it
  private ticked = new Set<string>()
  private perm: Todo[] = []
  private typing = new Map<string, string[]>() // Kitchen's text is in the input box: what the owner types meanwhile comes after its Enter
  private boxes = new Map<string, Box>() // what the owner may have left unsent there

  private stops = new Map<string, number>() // when it last said it stopped
  private moves = new Map<string, { at: number; to: string }[]>() // pane -> the conversations it went to after its own
  private held = new Set<string>() // continued sessions with no prompt yet: Claude may be asking "Resume this conversation?"

  constructor(private d: DeliveryDeps) {}

  /** Type nothing there until a prompt was submitted. */
  hold(sessionId: string): void {
    this.held.add(sessionId)
    this.boxes.delete(sessionId)
  }

  /** Nothing is typed there before the owner's first message. */
  isHeld(sessionId: string): boolean {
    return this.held.has(sessionId)
  }

  /** Told with every hook: the conversation this pane holds. */
  moved(pane: string, conversation: string): void {
    if (this.conversation(pane) !== conversation) this.moves.set(pane, [...(this.moves.get(pane) ?? []), { at: Date.now(), to: conversation }])
  }

  private conversation(pane: string, at = Infinity): string {
    return this.moves.get(pane)?.findLast((m) => m.at <= at)?.to ?? pane
  }

  /** Whatever the owner's terminal sends. */
  keys(sessionId: string, data: string): void {
    const later = this.typing.get(sessionId)
    if (later) return void later.push(data)
    const idle = this.d.registry.get(sessionId)?.status === 'idle'
    const box = this.boxes.get(sessionId) ?? EMPTY
    // in an empty box Left only opens agent view, and the session would go on under an id Kitchen does not know
    if (idle && box.text === '' && LEFT.test(data) && !this.mayBeAsking(sessionId)) return
    this.boxes.set(sessionId, press(box, data, idle, this.d.cols?.(sessionId) ?? 0, Date.now()))
    this.d.write(sessionId, data)
  }

  /** Lines read from the chef's transcript: they show that what was entered was sent. */
  read(sessionId: string, events: AgentEvent[]): void {
    const box = this.boxes.get(sessionId)
    if (!box?.entered && !box?.sent) return
    // a slash command is no message, but its line says that its menu is closed; some are saved as a user's turn
    const sent = events.filter((e) => e.kind === 'command' || (e.kind === 'text' && (fromOwner(e) || (e.role === 'user' && kitchenLine(e.text)) || (e.role === 'user' && /^<(command-|local-command-stdout|bash-)/.test(e.text.trim())))))
    const next = sent.reduce((b, e) => wrote(b, e.ts), box)
    // Kitchen's own words in the transcript prove they left the box, even if the owner typed before this was read
    const k = next.entered ? undefined : next.sent
    const proven = k && sent.some((e) => e.kind === 'text' && e.ts >= k.at && e.text.includes(k.text.trim()))
    this.boxes.set(sessionId, proven ? k.after : next)
  }

  /** The chef is free, but the owner may have unsent text there: this is what a delivery waits for. */
  draft(sessionId: string): boolean {
    return this.d.registry.get(sessionId)?.status === 'idle' && (this.boxes.get(sessionId) ?? EMPTY).text !== ''
  }

  /** Send this text to this chef, once it is idle, asks nothing and has nothing half typed. `key`: a second one of the same name is ignored. */
  send(key: string, m: Message): void {
    if (this.queued.has(key)) return
    // Claude reads a backslash before Enter as a new line, and Enter after "@name" or "/name" picks from its list
    this.queued.set(key, { ...m, text: clean(m.text).replace(/(\\|\s[@/]\S*)$/, '$1 ') })
    this.flush()
  }

  /** Owner to-dos from the file plus in-memory permission to-dos, with queued state overlaid. */
  todos(): Todo[] {
    // a ticked to-do with no delivery record and not queued now was cut off (app closed): show it, don't rewrite the file
    const file = this.d.load().map((t) =>
      this.queued.has(t.id) ? { ...t, delivery: 'queued' as const, ...this.why(this.target(t.sessionId)?.id ?? '') } : t.done && !t.delivery ? { ...t, delivery: 'not-delivered' as const } : t
    )
    return [...file, ...this.perm]
  }

  private why(sessionId: string): Pick<Todo, 'held' | 'draft'> {
    return this.isHeld(sessionId) ? { held: true } : this.draft(sessionId) ? { draft: true } : {}
  }

  tick(todoId: string, note?: string): void {
    const t = this.d.load().find((x) => x.id === todoId)
    if (!t || t.source === 'permission' || t.done || this.ticked.has(todoId)) return
    this.ticked.add(todoId)
    const n = note ? clean(note) : ''
    this.d.append({ op: 'tick', id: todoId, ...(n ? { note: n } : {}), ts: Date.now() })
    this.send(todoId, {
      session: t.sessionId,
      text: t.source === 'approval' ? `Owner approved: ${clean(t.text)}.` : `Owner finished: ${clean(t.text)}.` + (n ? ` Note: ${n}` : ''),
      stands: () => {
        const a = this.target(t.sessionId)
        if (!a) return true
        // a to-do from before a /clear means nothing to the new conversation
        if (this.conversation(a.id) !== this.conversation(t.sessionId!, t.created)) return false
        // an approval can wait for minutes, and its step may change
        return t.source !== 'approval' || this.d.approvalStands(t, a)
      },
      done: (ok) => this.d.append({ op: 'delivery', id: todoId, result: ok ? 'delivered' : 'not-delivered', ts: Date.now() })
    })
  }

  onHook(h: HookMsg): void {
    if (h.event === 'UserPromptSubmit') this.held.delete(h.sessionId)
    if (h.event === 'Stop') this.stops.set(h.sessionId, Date.now())
    const s = statusFromHook(h)
    if (h.event === 'Notification' && s === 'needs-you') this.addPermission(h)
    else if (h.event !== 'Notification' || s === 'idle') this.closePermission(h.sessionId)
    this.flush(h.sessionId, s)
    this.d.onChange?.()
  }

  /** The agent went on by itself: its permission was answered. */
  answered(sessionId: string): void {
    this.closePermission(sessionId)
    this.flush()
    this.d.onChange?.()
  }

  private closePermission(sessionId: string): void {
    for (const p of this.perm) if (p.sessionId === sessionId && !p.done) ((p.done = true), (p.doneAt = Date.now()))
    this.perm = this.perm.filter((p) => !p.done).concat(this.perm.filter((p) => p.done).slice(-5))
  }

  private addPermission(h: HookMsg): void {
    this.perm = this.perm.filter((p) => !(p.sessionId === h.sessionId && !p.done)) // one open per agent
    this.perm.push({
      id: `perm:${h.sessionId}:${Date.now()}`,
      text: h.message ? clean(h.message) : 'needs you',
      sessionId: h.sessionId,
      created: Date.now(),
      source: 'permission'
    })
  }

  // only the agent that asked: another chef of the same project knows nothing about it
  private target(session: string | undefined): Agent | undefined {
    const a = session ? this.d.registry.holder(session) : undefined
    return a?.kind === 'launched' && a.status !== 'done' && a.status !== 'failed' ? a : undefined
  }

  // A cook's permission prompt opens in its chef's terminal, and the notice comes seconds late: Enter there would approve it.
  private mayBeAsking(chef: string): boolean {
    if (this.perm.some((p) => p.sessionId === chef && !p.done)) return true
    const all = this.d.registry.all()
    const below = [chef]
    for (const p of below) for (const a of all) if (a.parentId === p && !below.includes(a.id)) below.push(a.id)
    return all.some((a) => a.id !== chef && below.includes(a.id) && a.status === 'running' && Date.now() - a.lastActivity < STALE_MS)
  }

  /** Re-resolve queued ticks (e.g. a target exited); ones with no target become not-delivered. */
  resolve(): void {
    if (this.queued.size) this.flush()
  }

  /** App closing: nothing queued will ever be typed. */
  shutdown(): void {
    for (const key of [...this.queued.keys()]) this.finish(key, false)
  }

  private finish(key: string, delivered: boolean): void {
    const m = this.queued.get(key)
    this.queued.delete(key)
    m?.done(delivered)
  }

  /** Kitchen is done with the box: the owner's keys of the meantime, one by one. */
  private release(sessionId: string): void {
    const later = this.typing.get(sessionId)
    this.typing.delete(sessionId)
    if (!later?.length) return this.flush()
    this.keys(sessionId, later.shift()!)
    this.typing.set(sessionId, later)
    setTimeout(() => this.release(sessionId), KEY_MS)
  }

  /** Why nothing may be typed there now; undefined = it may. */
  waits(a: Agent, status: string = a.status): ChatWait | undefined {
    if (this.held.has(a.id)) return 'start'
    if (status === 'needs-you') return 'question'
    if (status !== 'idle' || this.typing.has(a.id)) return 'busy' // never type while running or at a prompt
    if (this.mayBeAsking(a.id)) return this.perm.some((p) => p.sessionId === a.id && !p.done) ? 'question' : 'helper'
    return (this.boxes.get(a.id) ?? EMPTY).text !== '' ? 'draft' : undefined // nor behind what the owner may have half typed
  }

  // hookSession/hookStatus: the hook just seen is newer than the registry's copy of that session.
  private flush(hookSession?: string, hookStatus?: string): void {
    for (const [key, m] of [...this.queued]) {
      const a = this.target(m.session)
      if (!a) {
        this.finish(key, false)
        continue
      }
      if (this.waits(a, a.id === hookSession && hookStatus ? hookStatus : a.status)) continue
      const stop = this.stops.get(a.id)
      if (Date.now() - Math.max(stop ?? 0, a.lastActivity) < REST_MS) continue // the timer in index.ts asks again
      let ok = false
      try {
        ok = (m.stands?.() ?? true) && this.d.write(a.id, m.text)
      } catch {
        ok = false
      }
      if (!ok) {
        this.finish(key, false)
        continue
      }
      this.typing.set(a.id, [])
      // Enter as its own write so the TUI sees a keypress, not a paste ending in a newline
      setTimeout(() => {
        // only while still idle: a permission prompt must never get an Enter
        const still = m.stands?.() ?? true
        if (still && this.stops.get(a.id) === stop && this.d.owns(a.id) && this.d.registry.get(a.id)?.status === 'idle' && !this.mayBeAsking(a.id)) {
          const at = Date.now() // before the write: on a busy computer the line can be stamped before write() returns
          this.d.write(a.id, '\r')
          // over once its line is in the transcript, like the owner's own
          this.boxes.set(a.id, { text: m.text, entered: at, sent: { at, text: m.text, after: EMPTY } })
          this.finish(key, true)
        } else {
          // take the text back, and keep it queued. Ctrl+U clears one screen line, so enough for a narrow terminal, all in one
          // write: surplus presses are harmless there, but one sent on its own to an empty box makes later typing vanish.
          // Only Kitchen's text is in the box: the owner's keys are kept back until this is done
          this.d.write(a.id, '\x15'.repeat(Math.ceil(m.text.length / 20) + 1))
          if (!still) this.finish(key, false)
        }
        this.d.onChange?.()
        setTimeout(() => this.release(a.id), AFTER_MS)
      }, ENTER_MS)
    }
    this.d.onChange?.()
  }
}
