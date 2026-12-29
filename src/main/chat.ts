// The Chat screen's conversations, read from the session files before anything is trimmed. Only what the owner wrote
// and was not sent is saved: the rest comes back after a start from the files the watcher reads anyway.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import type { Agent, ChatMessage, ChatRoom, ChatState, ChatWait } from '../shared/types'
import { CHAT_LINE, cleanName } from '../shared/user-text'
import type { Registry } from './agents/registry'
import type { Delivery } from './todos/delivery'

// shortcut: older messages of one conversation are let go; they stay in the session files
const MAX_ROOM = 1000
// a back-and-forth worth a warning: this many messages in this time, each side at least a quarter of them
const LOOPS = [
  { messages: 12, ms: 10 * 60_000, time: '10 minutes' },
  { messages: 40, ms: 6 * 3600_000, time: '6 hours' }
]
const QUIET_MS = 5000 // an idle chef with nothing new for so long is not answering any more
const SILENT_MS = 30 * 60_000 // a session elsewhere may never say that it stopped
const HELPER_ID = /^a[0-9a-f]{12,}$/

/** Who, as the files say it: 's:' a session, 'h:' a helper's file, 'p:' a session's address, 'n:' the name its writer used. */
type Ref = string
interface Sent { id: string; at: number; text: string; from: Ref; to: Ref; state: 'sent' | 'delivered' | 'refused' | 'failed'; msg?: string; joined?: true; room?: string; gone?: string }
interface Own {
  id: string
  at: number
  text: string
  agent: string // written to
  session: Ref
  state: 'waiting' | 'sent' | 'delivered' | 'failed'
  turn?: 'open' | 'done' | 'stopped' | 'error'
  heard?: number // when its last line was read
  reply?: { at: number; text: string }
}
type Obj = Record<string, any> // transcript format is undocumented: treat every field as optional

export const str = (v: unknown): string => (typeof v === 'string' ? v : '')
export const said = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b: Obj) => b?.type === 'text').map((b: Obj) => str(b.text)).join('\n') : '')
const plain = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, ' ').trim()
const alive = (a: Agent | undefined): a is Agent => !!a && a.status !== 'done' && a.status !== 'failed'
/** Lines worth parsing: a session file can hold tens of megabytes. */
const MARKS = ['"SendMessage"', 'msg_id', '"kind":"peer"', '"kind":"coordinator"', CHAT_LINE.trimEnd()]
const POSES = /^\W*(you|(the |your )?(owner|kitchen))\W*$/i // a name that would read like the owner or Kitchen
export const noPose = (name: string): string => (POSES.test(name.normalize('NFKC').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')) ? `Agent “${name}”` : name)

interface Deps {
  file?: string // the owner's messages that were not sent
  registry: Pick<Registry, 'get' | 'holder' | 'all' | 'conversation'>
  delivery: Pick<Delivery, 'send' | 'waits'>
  now?: () => number
}

export class Chat {
  private msgs: Sent[] = []
  private own: Own[] = []
  private calls = new Map<string, Sent>() // SendMessage calls with no result yet
  private seen = new Set<string>() // calls and lines already taken: a file can be read again, and /clear copies a helper's
  private turns = new Map<Ref, Own>() // sessions that are answering the owner
  private addresses = new Map<Ref, Ref>() // 'p:' -> its session
  private aliases = new Map<string, Ref>() // writer and the name it used -> who got it
  private names = new Map<Ref, string>()
  private leads = new Map<Ref, Ref>() // helper -> the session it works for
  private files = new Map<Ref, number>() // files read -> the time of their first line
  private agents = new Map<Ref, string>() // the agent a session was last: it stays so when its pane is gone
  private moved = new Map<string, string>() // a conversation's earlier id -> its id now
  private dirty = false
  private quickUntil = Infinity
  private reach = ''
  private now: () => number

  constructor(private d: Deps) {
    this.now = d.now ?? Date.now
    try {
      const saved = d.file && fs.existsSync(d.file) ? (JSON.parse(fs.readFileSync(d.file, 'utf8')) as Obj[]) : []
      for (const o of saved) {
        const session = 's:' + str(o.session)
        this.own.push({ id: str(o.id), at: Number(o.at), text: str(o.text), agent: '', session, state: 'failed' })
        this.names.set(session, str(o.name))
      }
    } catch (e) {
      console.error('[kitchen] chat', e)
    }
  }

  /** The owner's texts that are not sent outlive a quit or a crash. */
  private save(): void {
    if (!this.d.file) return
    const left = this.own.filter((o) => o.state === 'waiting' || o.state === 'failed')
    const tmp = `${this.d.file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(tmp, JSON.stringify(left.map((o) => ({ id: o.id, at: o.at, text: o.text, session: o.session.slice(2), name: this.d.registry.get(this.agentOf(o.session))?.title ?? this.names.get(o.session) ?? '' }))))
      fs.renameSync(tmp, this.d.file)
    } catch (e) {
      console.error('[kitchen] chat', e)
    }
  }

  /** Something the page shows is different since the last call. */
  changed(): boolean {
    const reach = JSON.stringify([this.reachable(), [...this.turns.values()].filter((o) => this.quiet(o)).length])
    const yes = this.dirty || reach !== this.reach || this.now() > this.quickUntil
    this.reach = reach
    this.dirty = false
    if (yes) this.quickUntil = Infinity // set again by the view that follows
    return yes
  }

  /** New lines of one session's or helper's file. */
  read(e: { sessionId: string; agentId?: string }, lines: string[]): void {
    const me = e.agentId ? 'h:' + e.agentId : 's:' + e.sessionId
    if (e.agentId) this.leads.set(me, 's:' + e.sessionId)
    if (!this.files.has(me)) for (const l of lines) if (l.includes('"timestamp":"')) {
      this.files.set(me, Date.parse(l.split('"timestamp":"')[1].slice(0, 24)) || 0)
      break
    }
    for (const l of lines) {
      if (!this.turns.has(me) && !MARKS.some((m) => l.includes(m)) && !(this.calls.size && l.includes('"tool_result"'))) continue
      try {
        this.line(me, 's:' + e.sessionId, JSON.parse(l))
      } catch {
        // half a line, or not what it was
      }
    }
  }

  private line(me: Ref, lead: Ref, r: Obj): void {
    const at = Date.parse(r.timestamp) || this.now()
    const content = r.message?.content
    const blocks: Obj[] = Array.isArray(content) ? content : []
    if (r.type === 'assistant') {
      for (const b of blocks) {
        const text = str(b?.input?.message)
        if (b?.type !== 'tool_use' || b.name !== 'SendMessage' || !text || !b.id || !this.first(b.id)) continue
        const to = str(b.input.to)
        this.calls.set(b.id, { id: b.id, at, text, from: me, to: to === 'main' ? lead : to.startsWith('uds:') ? 'p:' + to : HELPER_ID.test(to) ? 'h:agent-' + to : 'n:' + to, state: 'sent' })
      }
      this.answer(me, r, blocks, at)
    } else if (r.type === 'queue-operation') {
      // success comes first, the refusal after it
      const id = /^\[Cross-session delivery notice\][^:]* was refused .*?msg_id: ([\w-]+)/.exec(str(r.content))?.[1]
      const m = id && this.msgs.find((x) => x.msg === id && x.from === me && x.state === 'sent')
      if (m) Object.assign(m, { gone: this.resolve(m), state: 'refused' }), (this.dirty = true) // not whoever takes that name later
    } else if (r.type === 'system' && r.subtype === 'turn_duration') {
      this.over(me, 'done')
      for (const [id, c] of this.calls) if (c.from === me) this.calls.delete(id) // no result will come
    }
    else if (r.type === 'user' || (r.type === 'attachment' && r.attachment?.type === 'queued_command')) {
      for (const b of blocks) if (b?.type === 'tool_result') this.result(b, r.toolUseResult)
      const o: Obj = r.attachment?.origin ?? r.origin ?? {}
      const text = said(r.attachment ? r.attachment.prompt : content)
      if (o.kind === 'peer' || o.kind === 'coordinator') this.receive(me, lead, o, text, at, str(r.uuid))
      this.typed(me, r, str(o.kind), text, at)
    }
  }

  private first(id: string): boolean {
    if (!id || this.seen.has(id)) return !id
    this.seen.add(id)
    return true
  }

  // ---- between agents ----

  private result(b: Obj, u: Obj | undefined): void {
    const call = this.calls.get(b.tool_use_id)
    if (!call) return
    this.calls.delete(b.tool_use_id)
    this.dirty = true
    if (b.is_error === true || u?.success === false) return void this.msgs.push({ ...call, state: 'failed' })
    const msg = str(u?.msg_id) || undefined
    // its receiver may have been read first
    const fit = this.msgs.filter((m) => m.state === 'delivered' && (msg ? m.msg === msg && m.from.startsWith('p:') : !m.msg && this.pairs(call, m)))
    const got = fit.find((m) => this.resolve(call) === this.agentOf(m.to)) ?? fit[0]
    if (got) this.join({ ...call, msg }, got)
    else this.msgs.push({ ...call, msg })
  }

  private receive(me: Ref, lead: Ref, o: Obj, raw: string, at: number, uuid: string): void {
    if (!this.first(uuid)) return
    const msg = str(o.msg_id) || undefined
    const from = o.kind === 'coordinator' ? lead : o.senderTaskId ? 'h:agent-' + o.senderTaskId : 'p:' + (str(o.from) || str(o.name))
    const name = cleanName(o.name)
    if (name) this.names.set(from, name)
    if (from.startsWith('h:')) this.leads.set(from, lead)
    const text = o.kind === 'coordinator' ? raw.replace(/^The coordinator sent a message[^\n]*:\n/, '').replace(/\n\nAddress this before[^\n]*$/, '') : str(o.body)
    if (msg && this.msgs.some((m) => m.msg === msg && m.state === 'delivered')) return
    const got: Sent = { id: msg ?? uuid, at, text, from, to: me, state: 'delivered', msg }
    const fit = this.msgs.filter((m) => (msg ? m.msg === msg : m.state === 'sent' && !m.msg && this.pairs(m, got)))
    const sent = fit.find((m) => this.resolve(m) === this.agentOf(me)) ?? fit[0]
    this.dirty = true
    if (!sent) return void this.msgs.push(got)
    this.msgs.splice(this.msgs.indexOf(sent), 1)
    this.msgs.push(got)
    this.join(sent, got)
  }

  /** No message id between a chef and its helpers: the same text, in the same direction, that nobody else has. */
  private pairs(sent: Sent, got: Sent): boolean {
    if (plain(sent.text) !== plain(got.text)) return false
    if (got.to.startsWith('s:')) return sent.to === got.to && sent.from === got.from
    // a name can be another helper's by now, an id cannot
    return !got.joined && sent.from === got.from && (!sent.to.startsWith('h:') || sent.to === got.to)
  }

  private join(sent: Sent, got: Sent): void {
    if (got.from.startsWith('p:')) {
      this.addresses.set(got.from, sent.from)
      this.names.set(sent.from, this.names.get(got.from) ?? '')
    }
    Object.assign(got, { room: got.room ?? sent.room, id: got.room ? got.id : sent.id, at: sent.at, text: sent.text, from: sent.from, joined: true })
    if (sent.to.startsWith('n:')) {
      if (!got.to.startsWith('h:')) this.aliases.set(sent.from + sent.to, got.to)
      else if (!this.names.has(got.to)) this.names.set(got.to, cleanName(sent.to.slice(2))) // several can share it: resolve() picks
    }
    if (sent.to.startsWith('p:')) this.addresses.set(sent.to, got.to)
  }

  // ---- the owner and a chef ----

  /** Only what stands in a chef's own file as typed counts: a helper's task, a script's prompt or a message can hold the same words. */
  private typed(me: Ref, r: Obj, origin: string, text: string, at: number): void {
    const t = text.trim()
    if (me.startsWith('s:') && (origin || 'human') === 'human' && r.isMeta !== true && !str(r.entrypoint).startsWith('sdk') && t.startsWith(CHAT_LINE.trimEnd())) {
      if (!this.first(str(r.uuid))) return
      this.over(me, 'done')
      const words = t.slice(CHAT_LINE.length)
      const agent = this.agentOf(me)
      const sent = this.own.filter((o) => o.state === 'sent' && o.agent === agent)
      const o = sent.find((x) => plain(x.text) === plain(words)) ?? sent[0] ?? { id: str(r.uuid) || randomUUID(), at, text: words, agent, session: me, state: 'delivered' as const }
      if (!this.own.includes(o)) this.own.push(o)
      Object.assign(o, { session: me, state: 'delivered', turn: 'open', heard: this.now() })
      this.turns.set(me, o)
      this.dirty = true
    } else if (t && r.type === 'user' && !(r.isMeta === true && !origin)) this.over(me, t.startsWith('[Request interrupted') ? 'stopped' : 'done')
  }

  private answer(me: Ref, r: Obj, blocks: Obj[], at: number): void {
    const o = this.turns.get(me)
    if (!o) return
    this.dirty = true
    o.heard = this.now()
    if (r.isApiErrorMessage === true) return void ((o.turn = 'error'), this.turns.delete(me))
    const text = said(blocks).trim()
    // all it says in this turn: what comes after a tool can be a mere "Saved"
    if (text) o.reply = { at, text: o.reply ? `${o.reply.text}\n\n${text}` : text }
    o.turn = text && r.message.stop_reason === 'end_turn' ? 'done' : 'open'
  }

  private over(me: Ref, how: 'done' | 'stopped'): void {
    const o = this.turns.get(me)
    if (!o) return
    o.turn = how
    this.turns.delete(me)
    this.dirty = true
  }

  /** Its turn was cut off without a word: nothing more will come. */
  private quiet(o: Own): boolean {
    const a = this.d.registry.get(this.agentOf(o.session))
    return !alive(a) || this.now() - Math.max(a.lastActivity, o.heard ?? 0) > (a.status === 'idle' ? QUIET_MS : a.kind === 'outside' ? SILENT_MS : Infinity)
  }

  /** Types it to this chef as soon as that is safe. False: it was not started in Kitchen, or is gone. */
  send(agent: string, text: string): boolean {
    if (!(agent in this.reachable())) return false
    const conversation = this.d.registry.conversation(agent)
    const o: Own = { id: randomUUID(), at: this.now(), text, agent, session: 's:' + conversation, state: 'waiting' }
    this.agents.set(o.session, agent)
    this.own.push(o)
    this.save()
    this.dirty = true
    this.d.delivery.send(`chat:${o.id}`, {
      session: agent,
      text: CHAT_LINE + text,
      stands: () => this.own.includes(o) && this.d.registry.conversation(agent) === conversation, // after /clear it would not know what this is about
      done: (ok) => {
        o.state = ok ? 'sent' : 'failed'
        this.save()
        this.dirty = true
      }
    })
    return true
  }

  /** A line of the owner is on its way to this chef, and not in its log yet. */
  onWay(agent: string): boolean {
    return this.own.some((o) => o.agent === agent && (o.state === 'waiting' || o.state === 'sent'))
  }

  /** The owner takes back what is not typed yet; gives its text. */
  take(id: string): string | undefined {
    const i = this.own.findIndex((o) => o.id === id && (o.state === 'waiting' || o.state === 'failed'))
    if (i < 0) return undefined
    this.dirty = true
    const [{ text }] = this.own.splice(i, 1)
    this.save()
    return text
  }

  /** The chefs Kitchen can type to, and what a text for each waits for. */
  reachable(): ChatState['reach'] {
    const out: Record<string, ChatWait | 'now'> = {}
    for (const a of this.d.registry.all()) if (a.kind === 'launched' && alive(a)) out[a.id] = this.d.delivery.waits(a) ?? 'now'
    return out
  }

  // ---- what the page gets ----

  /** The agent a message went to or came from, or the ref itself when Kitchen does not know it. */
  private agentOf(ref: Ref): string {
    const at = this.addresses.get(ref) ?? ref
    const key = at.slice(2)
    const id = at.startsWith('s:') ? this.d.registry.holder(key)?.id : at.startsWith('h:') ? this.d.registry.all().find((a) => a.id.endsWith('/' + key))?.id : undefined
    if (id) this.agents.set(at, id)
    return id ?? this.agents.get(at) ?? at
  }

  /** Its receiver's file is known from before this message, and the message is not in it. After a start old files are not read. */
  private unread(to: string, at: number): boolean {
    const file = to.includes('/agent-') ? 'h:' + to.slice(to.lastIndexOf('/') + 1) : /^[hs]:/.test(to) ? to : 's:' + this.d.registry.conversation(to)
    return at >= (this.files.get(file) ?? Infinity)
  }

  private resolve(m: Sent): string {
    const to = this.aliases.get(m.from + m.to) ?? m.to
    if (!to.startsWith('n:')) return this.agentOf(to)
    const name = to.slice(2)
    // a helper's name counts only for those who work for the same chef; the newest of that name
    const lead = this.leads.get(m.from) ?? m.from
    const known = [...this.names].findLast(([ref, n]) => n === name && ref.startsWith('h:') && this.leads.get(ref) === lead)?.[0]
    if (known) return this.agentOf(known)
    const named = this.d.registry.all().filter((a) => alive(a) && a.title === name && (!a.parentId || a.parentId === this.agentOf(lead)))
    return named.length === 1 ? named[0].id : to
  }

  nameOf(id: string): string {
    const title = this.d.registry.get(id)?.title
    if (title) this.names.set(id, title) // for when it is gone
    const name = title || this.names.get(id) || (id.startsWith('n:') && !id.startsWith('n:uds:') ? cleanName(id.slice(2)) : '')
    return !name ? (id.startsWith('h:') ? 'A helper' : 'A session elsewhere') : noPose(name)
  }

  view(asked: string | undefined, count: number, since?: string): ChatState {
    const rooms = new Map<string, { members: string[]; list: ChatMessage[]; of: (Sent | Own)[] }>()
    const memo = new Map<string, string>()
    const once = (key: string, f: () => string): string => memo.get(key) ?? (memo.set(key, f()), memo.get(key)!)
    const put = (members: string[], of: Sent | Own, ...m: ChatMessage[]): string => {
      const id = members.length === 1 ? 'you+' + members[0] : members.join('+')
      const room = rooms.get(id) ?? { members, list: [], of: [] }
      rooms.set(id, room)
      room.list.push(...m)
      room.of.push(of)
      return id
    }
    for (const m of this.msgs) {
      const from = once(m.from, () => this.agentOf(m.from))
      const to = m.gone ?? once(m.from + ' ' + m.to, () => this.resolve(m))
      if (from === to) continue
      const state = m.state === 'sent' && this.unread(to, m.at) ? 'unread' : m.state
      const id = put([from, to].sort(), m, { id: m.id, at: m.at, from, text: m.text, ...(state === 'delivered' ? {} : { state }) })
      if (m.room && m.room !== id) this.moved.set(m.room, id)
      m.room = id
    }
    for (const o of this.own) {
      const agent = this.agentOf(o.session)
      const turn = o.turn === 'open' ? (this.quiet(o) ? 'stopped' : 'working') : o.turn !== 'done' ? o.turn : o.reply ? undefined : 'silent'
      const state = o.state === 'delivered' ? turn : o.state
      put([agent], o, { id: o.id, at: o.at, text: o.text, ...(state ? { state } : {}) }, ...(o.reply && state !== 'working' ? [{ id: o.id + ':reply', at: o.reply.at, from: agent, text: o.reply.text }] : []))
    }
    const list = [...rooms].map(([id, r]): ChatRoom => {
      r.list.sort((a, b) => a.at - b.at)
      const quick = r.members.length === 2 && LOOPS.flatMap(({ messages, ms, time }) => {
        const late = r.list.filter((m) => m.at > this.now() - ms)
        const first = late.filter((m) => m.from === r.members[0]).length
        if (late.length < messages || Math.min(first, late.length - first) * 4 < late.length) return []
        this.quickUntil = Math.min(this.quickUntil, late[late.length - messages].at + ms)
        return [{ messages: late.length, time }]
      })[0]
      if (r.of.length > MAX_ROOM) {
        const old = new Set(r.of.sort((a, b) => a.at - b.at).slice(0, r.of.length - MAX_ROOM))
        this.msgs = this.msgs.filter((m) => !old.has(m))
        this.own = this.own.filter((o) => !old.has(o))
      }
      return { id, members: r.members.map((m) => ({ id: m, name: this.nameOf(m) })), last: r.list.at(-1)!.at, total: r.list.length, ...(quick ? { quick } : {}), ...(r.of.some((o) => 'session' in o && o.state === 'failed') ? { unsent: true } : {}) }
    })
    let room = asked
    for (let i = 0; room && !rooms.has(room) && this.moved.has(room) && i < 9; i++) room = this.moved.get(room)
    const all = rooms.get(room ?? '')?.list ?? []
    const from = since ? all.findIndex((m) => m.id === since) : -1
    const start = Math.max(0, all.length - Math.max(0, count))
    return { rooms: list, reach: this.reachable(), ...(room ? { room } : {}), messages: all.slice(from < 0 ? start : Math.min(from, start)) }
  }
}
