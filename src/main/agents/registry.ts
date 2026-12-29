import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Agent, AgentEvent, AgentStatus } from '../../shared/types'
import type { WatchEvent } from '../watch/watcher'
import { classifyUser, cleanName } from '../../shared/user-text'
import { classify } from './classify'
import { isFreeCookCommand, linkFreeCook } from './link-free-cooks'

export const STALE_MS = 10 * 60_000
const CANDIDATE_KEEP_MS = 15 * 60_000
const MAX_ALIASES = 200
const MAX_CALLERS = 2000
const INTERRUPTED = '[Request interrupted by user'
// how Claude names a folder's place under projects/
const slug = (p: string): string => p.replace(/[^a-z0-9]/gi, '-').toLowerCase()

type Extra = { firstMeta?: { cwd?: string; entrypoint?: string }; cookLinked?: boolean; announced?: boolean; adoptedDone?: boolean; endedAt?: number; moved?: string; lead?: string; turnEnd?: number; busy?: number }
type Names = { rename?: string; claude?: string; first?: string }
/** The names the owner typed, by conversation; '' = none. */
type Typed = { get(conversation: string): string | undefined; set(conversation: string, name: string): unknown }
type Call = { sessionId: string; command: string; ts: number }

export class Registry extends EventEmitter {
  private agents = new Map<string, Agent>()
  private extra = new Map<string, Extra>()
  private launched = new Map<string, string>() // sessionId -> tab
  private launchedAt = new Map<string, number>() // sessionId -> launch time
  private adopted = new Map<string, string>() // new session id -> launched id; oldest dropped past MAX_ALIASES
  private exited = new Set<string>() // launched ids whose process ended (one per launch, like `launched`)
  private calls: Call[] = []
  private callers = new Map<string, string>() // Agent/Task tool_use id -> agent whose transcript holds it; oldest dropped past MAX_CALLERS
  private waiting = new Map<string, string>() // tool_use id -> subagent whose meta arrived before its caller's events
  private pendingCooks = new Map<string, { prompt: string; ts: number }>()
  // chef -> its open question: when it was asked, the calls that had no result then, and the status to take once it closes
  private asked = new Map<string, { at: number; calls: [who: string, call: string][]; after: AgentStatus }>()
  private open = new Map<string, Map<string, number>>() // agent -> tool calls with no result yet, and since when
  private holds = new Map<string, string>() // launched id -> the conversation its pane holds now
  private continued = new Map<string, string>() // watched sessions that went on here -> their transcript
  private now: () => number
  private named = new Map<string, Names>() // by conversation: what its transcript calls it
  private typed: Typed
  private profiles: string[]
  private created: number

  constructor(opts: { now?: () => number; freeCookProfiles?: string[]; names?: Typed } = {}) {
    super()
    this.typed = opts.names ?? new Map<string, string>()
    this.profiles = opts.freeCookProfiles ?? []
    this.now = opts.now ?? Date.now
    this.created = this.now()
  }

  get(id: string): Agent | undefined {
    return this.agents.get(id)
  }

  // Announced agents only: an outside session shows up with its first visible event.
  all(): Agent[] {
    return [...this.agents.values()].filter((a) => this.extra.get(a.id)?.announced)
  }

  markLaunched(sessionId: string, tab: string): void {
    this.launched.set(sessionId, tab)
    this.launchedAt.set(sessionId, this.now())
    const a = this.agents.get(sessionId)
    if (a) {
      a.startedAt = this.launchedAt.get(sessionId)
      a.kind = 'launched'
      a.steerable = true
      a.tab = tab
      this.announce(a)
      this.follow(a)
    }
  }

  /** The folder to continue a watched session in; throws why it cannot be continued here. */
  resumable(id: string): string {
    const conv = this.conversation(id)
    const busy = (pane: string): boolean => this.launched.has(pane) && !this.exited.has(pane) // a failed try leaves it in neither
    if (busy(conv) || [...this.holds].some(([pane, held]) => held === conv && busy(pane)))
      throw new Error('This session already runs in Kitchen.')
    const a = this.agents.get(id)
    if (a?.kind !== 'outside' || a.tab === 'Background') throw new Error('This session cannot be continued here.')
    const x = this.extra.get(id)!
    const cwd = x.moved ?? x.firstMeta?.cwd // /cd moves a session, and Claude resumes it only from there
    if (!cwd) throw new Error('Its folder is not known.')
    return cwd
  }

  /** It goes on in our pane: the same agent, so the same cook, table, name and notes. The returned call takes that back. */
  markResumed(id: string): () => void {
    const a = this.agents.get(id)!
    const x = this.extra.get(id)!
    const { kind, steerable, status } = a
    const { adoptedDone, endedAt } = x
    this.finishBelow(id) // the helpers of the closed copy are over; one that writes again comes back
    this.continued.set(id, a.filePath)
    this.adopted.delete(id) // a pane that had it and moved on must not take its lines any more
    this.exited.delete(id)
    x.adoptedDone = false
    delete x.endedAt
    this.launched.set(id, a.tab)
    Object.assign(a, { kind: 'launched', steerable: true, status: 'running' })
    this.announce(a)
    return () => {
      this.launched.delete(id)
      this.continued.delete(id)
      x.adoptedDone = adoptedDone
      x.endedAt = endedAt
      Object.assign(a, { kind, steerable, status })
      this.announce(a)
    }
  }

  /** The full path of the folder it works in; '' = not known. */
  folder(id: string): string {
    const x = this.extra.get(id)
    return x?.moved ?? x?.firstMeta?.cwd ?? ''
  }

  /** The conversation this agent holds now: its own, unless it is a pane after /clear or /resume. */
  conversation(id: string): string {
    return this.holds.get(id) ?? id
  }

  // A head chef is called what the conversation it holds is called: typed, /rename, Claude's own, first request.
  private retitle(a: Agent): boolean {
    if (this.extra.get(a.id)!.lead) return false // a helper keeps its own title
    const conv = this.conversation(a.id)
    const n = this.named.get(conv)
    const chef = a.kind !== 'freecook'
    const title = (chef && (this.typed.get(conv) || n?.rename || n?.claude)) || n?.first || 'new agent'
    const conversation = chef ? conv : undefined
    if (a.title === title && a.conversation === conversation) return false
    a.title = title
    a.conversation = conversation
    return true
  }

  private refresh(a: Agent): void {
    if (this.retitle(a) && this.extra.get(a.id)!.announced) this.emit('agent-updated', a)
  }

  /** The owner's name for the conversation a head chef holds; false when it holds another one by now. */
  rename(id: string, conversation: unknown, name: unknown): boolean {
    // a pane with no transcript yet is known only by its launch
    if (!this.agents.has(id) && this.launched.has(id) && !this.exited.has(id) && conversation === this.conversation(id)) this.seat(id)
    const held = this.agents.get(id)?.conversation
    if (held === undefined || held !== conversation || typeof name !== 'string') return false
    this.typed.set(held, cleanName(name))
    for (const a of this.agents.values()) this.refresh(a)
    return true
  }

  private seat(id: string): void {
    const a: Agent = { id, kind: 'launched', steerable: true, title: id, tab: this.launched.get(id)!, status: 'running', filePath: '', lastActivity: this.now(), startedAt: this.launchedAt.get(id), fresh: true }
    this.agents.set(id, a)
    this.extra.set(id, {})
    this.retitle(a)
    this.announce(a)
  }

  /** The agent that now holds this conversation: a pane that resumed it, else itself. */
  holder(id: string): Agent | undefined {
    if (this.launched.has(id) && !this.exited.has(id)) return this.agents.get(id)
    return this.agents.get(this.adopted.get(this.holds.get(id) ?? id) ?? id)
  }

  // The pane's process ended: its adopted sessions go back to being their own agents.
  // True: it was a continued session, and is watched again.
  markExited(launchId: string): boolean {
    this.exited.add(launchId)
    this.launchedAt.delete(launchId)
    for (const [n, l] of this.adopted) if (l === launchId) this.adopted.delete(n)
    this.finishBelow(launchId)
    const file = this.continued.get(launchId)
    if (file === undefined) return false
    this.continued.delete(launchId)
    this.launched.delete(launchId)
    const a = this.agents.get(launchId)!
    this.extra.get(launchId)!.endedAt = this.now() // only lines newer than this wake it
    // after /clear or /resume with new work it stays with what its log shows: that one's lines still come here
    const held = this.conversation(launchId)
    const moved = held !== launchId && path.basename(a.filePath) === held + '.jsonl'
    if (moved) this.adopted.set(held, launchId)
    else this.holds.delete(launchId)
    Object.assign(a, { kind: 'outside', steerable: false, filePath: moved ? a.filePath : file })
    this.retitle(a)
    this.announce(a)
    return true
  }

  // the cooks ran in that process; one that writes again (its session goes on elsewhere) comes back
  private finishBelow(chef: string): void {
    const below = [chef]
    for (const p of below)
      for (const c of this.agents.values()) {
        if (c.parentId !== p || below.includes(c.id)) continue
        below.push(c.id)
        if (c.status === 'done' || c.status === 'failed') continue
        this.extra.get(c.id)!.endedAt = this.now()
        this.setStatus(c.id, 'done')
      }
  }

  // /clear and /resume give a launched pane a new session id: its events count as the launched id.
  adopt(sessionId: string, launchId: string): void {
    this.holds.set(launchId, sessionId)
    const pane = this.agents.get(launchId)
    if (pane) this.refresh(pane)
    if (sessionId === launchId || this.adopted.get(sessionId) === launchId || (this.launched.has(sessionId) && !this.exited.has(sessionId))) return
    this.adopted.set(sessionId, launchId)
    if (this.adopted.size > MAX_ALIASES) this.adopted.delete(this.adopted.keys().next().value!)
    const n = this.agents.get(sessionId)
    const nx = this.extra.get(sessionId)
    const l = this.agents.get(launchId)
    if (n && nx) {
      if (nx.announced) (this.setStatus(sessionId, 'done'), (nx.adoptedDone = n.status === 'done'))
      else (this.agents.delete(sessionId), this.extra.delete(sessionId), this.pendingCooks.delete(sessionId))
    }
    const lx = this.extra.get(launchId)
    if (l && lx) {
      if (n) l.filePath = n.filePath
      this.announce(l)
    }
    this.moveHelpers(sessionId, launchId)
    this.emit('adopted', sessionId, launchId)
  }

  // /resume: the old session's helpers and free cooks now show under the pane, keeping their ids
  private moveHelpers(from: string, to: string): void {
    for (const [k, v] of this.callers) if (v === from) this.callers.set(k, to) // a re-read meta must not send one back
    for (const c of this.calls) if (c.sessionId === from) c.sessionId = to
    const tab = this.launched.get(to)
    for (const c of this.agents.values()) {
      const x = this.extra.get(c.id)!
      if (!(x.lead === from || (c.kind === 'freecook' && c.parentId === from))) continue
      x.lead = to
      if (c.parentId === from) c.parentId = to
      c.tab = tab ?? c.tab
      this.announce(c)
    }
  }

  // helpers are shown in their lead's tab, whichever of them was seen first
  private follow(lead: Agent): void {
    for (const c of this.agents.values())
      if (this.extra.get(c.id)!.lead === lead.id && c.tab !== lead.tab) (c.tab = lead.tab), this.announce(c)
  }

  // agent-added the first time, agent-updated after; nothing for an agent not yet announced
  private announce(a: Agent, visible = true): void {
    const x = this.extra.get(a.id)!
    if (x.announced) return void this.emit('agent-updated', a)
    if (!visible && a.kind === 'outside') return
    x.announced = true
    this.emit('agent-added', a)
  }

  setStatus(id: string, s: AgentStatus): void {
    const a = this.agents.get(id)
    if (!a) return
    // the notice does not say who asked: any call open now, of the chef or a cook, may be the one
    if (s === 'needs-you') {
      const last = a.status === 'needs-you' ? this.asked.get(id) : undefined
      const was = (w: string, c: string): boolean => !!last?.calls.some(([v, d]) => v === w && d === c)
      // a call already open for long at the first notice is a long command, or was left by a cook that died
      const calls = this.crew(id).flatMap((w) =>
        [...(this.open.get(w) ?? [])].filter(([c, ts]) => ts > this.now() - STALE_MS || was(w, c)).map(([c]): [string, string] => [w, c])
      )
      this.asked.set(id, { at: this.now(), calls, after: last?.after ?? (a.status === 'idle' ? 'idle' : 'running') })
      // the notice is repeated for one prompt, so only a call that was not waiting before counts as another question
      if (last && calls.some(([w, c]) => !was(w, c))) this.emit('asked-again', a)
    }
    if (a.status === s) return
    a.status = s
    if (this.extra.get(id)?.announced) this.emit('agent-updated', a)
  }

  /** The chef and its unfinished cooks. */
  private crew(chef: string): string[] {
    const cooks = [...this.agents.values()].filter((a) => this.extra.get(a.id)!.lead === chef && a.status !== 'done' && a.status !== 'failed')
    return [chef, ...cooks.map((a) => a.id)]
  }

  private stillOpen(chef: string, cooksOnly = false): boolean {
    const crew = this.crew(chef)
    return !!this.asked.get(chef)?.calls.some(([w, c]) => !(cooksOnly && w === chef) && crew.includes(w) && this.open.get(w)?.has(c))
  }

  /** Only shown: what is for it still waits as for a chef at work, since Kitchen cannot see that its box is ready. */
  fresh(id: string, on: boolean): void {
    const a = this.agents.get(id)
    if (!a || !!a.fresh === on) return
    if (on) a.fresh = true
    else delete a.fresh
    if (this.extra.get(id)?.announced) this.emit('agent-updated', a)
  }

  /** A hook's status. False: a question may still be open, so the end or start of a turn is only remembered. */
  hookStatus(id: string, s: AgentStatus, event: string): boolean {
    const q = this.asked.get(id)
    // a Stop means the chef's own calls are over; a submitted prompt proves nothing, one can be sent into an open prompt
    const stop = event === 'Stop' || event === 'SessionStart' // SessionStart: also after a compaction, with a cook's prompt still open
    // with no call known, only a Stop with no cook going ends it: Claude cannot stop while its own prompt is open
    if (q && this.agents.get(id)?.status === 'needs-you' && s !== 'needs-you' && (q.calls.length ? this.stillOpen(id, stop) : !stop || this.crew(id).length > 1)) {
      q.after = s
      if (stop) q.calls = q.calls.filter(([w]) => w !== id)
      return false
    }
    this.setStatus(id, s)
    return true
  }

  // A watched chef has no hooks, so its transcript says when a turn ended and when it went on. Newest time wins.
  private followTurn(a: Agent, x: Extra, read: AgentEvent[]): void {
    const { turnEnd, busy } = x
    for (const e of read) {
      if (e.kind === 'turn_end' || (e.kind === 'text' && e.role === 'user' && e.text.startsWith(INTERRUPTED))) x.turnEnd = Math.max(x.turnEnd ?? 0, e.ts)
      else if (
        e.kind === 'tool_use' ||
        (e.kind === 'text' && (e.role === 'assistant' || (!e.meta && (e.origin ? e.origin === 'human' : classifyUser(e.text) === 'user'))))
      )
        x.busy = Math.max(x.busy ?? 0, e.ts)
    }
    if (a.kind !== 'outside' || a.status === 'done' || a.status === 'failed') return
    if (!x.turnEnd || (x.turnEnd === turnEnd && x.busy === busy)) return // no turn has ended, or nothing newer
    const s: AgentStatus = x.turnEnd >= (x.busy ?? 0) ? 'idle' : 'running'
    if (a.status !== 'needs-you') return this.setStatus(a.id, s)
    const q = this.asked.get(a.id)
    if (q) q.after = s // an open question stays
  }

  upsertFromWatch(e: WatchEvent, read: AgentEvent[], meta?: object): void {
    const events = read.filter((ev) => ev.kind !== 'turn_end' && ev.kind !== 'name' && ev.kind !== 'command')
    const commands = read.filter((ev) => ev.kind === 'command')
    const isSub = e.type !== 'session'
    const sid = this.adopted.get(e.sessionId) ?? e.sessionId
    const file = e.type === 'subagent-meta' ? e.path.replace(/\.meta\.json$/, '.jsonl') : e.path
    // a helper keeps the id it was first given, so adopting or exiting a pane never makes a second copy of it,
    // nor does /clear, which moves a running one to a file of the same name under the new session
    const id = isSub ? ([...this.agents.values()].find((k) => k.filePath === file || k.id.endsWith('/' + e.agentId))?.id ?? `${sid}/${e.agentId}`) : sid
    // kept by the transcript's own session: after /clear the old file is still the old conversation
    if (!isSub)
      for (const ev of read)
        if (ev.kind === 'name') this.named.set(e.sessionId, { ...this.named.get(e.sessionId), [ev.by]: cleanName(ev.name) })
    let a = this.agents.get(id)
    const isNew = !a
    if (!a) {
      let mtime: number
      try {
        mtime = fs.statSync(e.path).mtimeMs
      } catch {
        return
      }
      if (mtime < this.created - STALE_MS) return
      const kind = this.inFreeCookProfile(e.path)
        ? 'freecook'
        : isSub
          ? 'subagent'
          : this.launched.has(sid)
            ? 'launched'
            : 'outside'
      a = {
        id,
        kind,
        steerable: kind === 'launched',
        parentId: isSub ? sid : undefined,
        title: isSub ? e.agentId! : id,
        tab: isSub ? (this.agents.get(sid)?.tab ?? 'home') : this.launched.get(sid) ?? 'home',
        status: 'running',
        filePath: file,
        lastActivity: 0,
        startedAt: isSub ? undefined : this.launchedAt.get(sid) // a subagent starts at its own first record
      }
      this.agents.set(id, a)
      this.extra.set(id, isSub ? { lead: sid } : {})
    }
    const x = this.extra.get(id)!
    let changed = false
    if (!a.filePath) (a.filePath = file), (changed = true) // named before it had written
    let visible = false
    // a cook belongs to whoever holds the session it writes in now (/clear and /resume move it);
    // only something at least as new counts, so an older file read late never takes it back
    if (isSub && events.some((ev) => ev.ts >= Math.max(a.lastActivity, x.endedAt ?? 0))) {
      a.filePath = file
      if (x.lead !== sid) {
        if (a.parentId === x.lead) a.parentId = sid
        x.lead = sid
        a.tab = this.agents.get(sid)?.tab ?? a.tab
        changed = true
      }
    }
    if (!isSub && sid !== e.sessionId && events.length && a.filePath !== e.path) (a.filePath = e.path), (changed = true)

    if (meta && file === a.filePath) { // the file /clear left behind never says finished
      const m = meta as { description?: string; model?: string; finished?: boolean; toolUseId?: string }
      if (isSub && m.toolUseId) {
        for (const o of this.open.values()) o.delete(m.toolUseId) // that call has started, so nobody is asked about it
        const by = this.callers.get(m.toolUseId)
        const caller = by && !this.extra.get(by)?.lead ? x.lead : by // called by a chef: by now that is the cook's current one
        if (caller && caller !== a.parentId) (a.parentId = caller), (changed = true)
        else if (!caller) {
          this.waiting.set(m.toolUseId, id)
          if (this.waiting.size > MAX_CALLERS) this.waiting.delete(this.waiting.keys().next().value!)
        }
      }
      if (m.description && a.title !== m.description) (a.title = m.description), (changed = true)
      if (m.model && a.model !== m.model) (a.model = m.model), (changed = true)
      const st: AgentStatus = m.finished ? 'done' : x.endedAt ? a.status : 'running'
      if (a.status !== st) (a.status = st), (changed = true)
    }

    let lastTs = 0
    let newCall = false
    for (const ev of events) {
      lastTs = Math.max(lastTs, ev.ts)
      if (ev.kind === 'meta' && !isSub && ev.cwd && slug(ev.cwd) === path.basename(path.dirname(e.path)).toLowerCase()) x.moved = ev.cwd
      if (ev.kind === 'tool_use' && ev.id) this.open.set(id, (this.open.get(id) ?? new Map()).set(ev.id, ev.ts))
      if (ev.kind === 'tool_result') this.open.get(id)?.delete(ev.toolUseId)
      if (ev.kind === 'tool_use' && (ev.name === 'Agent' || ev.name === 'Task') && ev.id) this.noteCaller(ev.id, id)
      if (ev.kind === 'meta' && !x.firstMeta) {
        x.firstMeta = { cwd: ev.cwd, entrypoint: ev.entrypoint }
        if (!isSub && a.kind !== 'launched') changed = this.retab(a, x) || changed
      } else if (ev.kind === 'tool_use' && ev.name === 'Bash') {
        visible = true
        const c = (ev.input as { command?: unknown } | null)?.command
        if (typeof c === 'string' && isFreeCookCommand(c, this.profiles))
          (this.calls.push({ sessionId: sid, command: c, ts: ev.ts }), (newCall = true))
      } else if (ev.kind === 'usage') {
        if (!isSub && ev.model && ev.model !== '<synthetic>' && a.model !== ev.model) (a.model = ev.model), (changed = true)
      } else if (ev.kind === 'tool_use' || (ev.kind === 'text' && ev.role === 'assistant')) {
        visible = true
      } else if (ev.kind === 'text' && ev.role === 'user') {
        const real = classifyUser(ev.text) === 'user'
        visible ||= real
        if (a.kind === 'freecook' && !x.cookLinked) {
          x.cookLinked = true
          if (this.link(a, x, ev.text, ev.ts)) changed = true
          else this.pendingCooks.set(id, { prompt: ev.text, ts: ev.ts })
        }
        if (!isSub && real) {
          const n = this.named.get(e.sessionId) ?? {}
          n.first ||= cleanName(ev.text)
          this.named.set(e.sessionId, n)
        }
      }
    }
    const cwd = x.moved ?? x.firstMeta?.cwd
    if (!isSub && a.kind !== 'freecook' && cwd && a.cwd !== cwd) (a.cwd = cwd), (changed = true)
    if (this.retitle(a)) changed = true
    if (a.startedAt === undefined) {
      const first = events.reduce((m, ev) => (ev.ts > 0 && ev.ts < m ? ev.ts : m), Infinity) // ts 0 = a record with no readable time
      if (Number.isFinite(first)) (a.startedAt = first), (changed = true)
    }
    if (visible && x.adoptedDone) (x.adoptedDone = false), (a.status = 'running'), (changed = true)
    if (visible && x.endedAt && lastTs > x.endedAt) (delete x.endedAt), (a.status = 'running'), (changed = true)
    if (lastTs > a.lastActivity) (a.lastActivity = lastTs), (changed = true)
    const cutoff = this.now() - CANDIDATE_KEEP_MS
    this.calls = this.calls.filter((c) => c.ts >= cutoff)
    if (newCall) this.relinkPending(id)

    if (!isSub) this.followTurn(a, x, read)
    if (isNew || changed) this.announce(a, visible)
    // a helper seen before its lead (Windows can drop events) follows it to its tab
    if (!isSub && (isNew || changed)) this.follow(a)
    const chef = x.lead ?? id
    const q = this.asked.get(chef)
    if (q && this.agents.get(chef)?.status === 'needs-you') {
      // no call was known at the notice: only a result written since says something was answered
      const answered = q.calls.length ? !this.stillOpen(chef) : events.some((ev) => ev.kind === 'tool_result' && ev.ts > q.at)
      if (answered) (this.setStatus(chef, q.after), this.emit('resumed', chef))
    }
    // a refusal or Esc ends the chef's turn without any hook
    const end = events.at(-1)
    if (!isSub && end?.kind === 'text' && end.role === 'user' && end.text.startsWith(INTERRUPTED)) this.hookStatus(id, 'idle', 'Stop')
    if (commands.length) this.emit('commands', id, commands)
    // the third value is the transcript's own session id: `id` changes meaning after /clear
    if (events.length) this.emit('events', id, events, e.sessionId)
  }

  private noteCaller(toolUseId: string, agentId: string): void {
    this.callers.set(toolUseId, agentId)
    if (this.callers.size > MAX_CALLERS) this.callers.delete(this.callers.keys().next().value!)
    const child = this.waiting.get(toolUseId)
    const c = child ? this.agents.get(child) : undefined
    this.waiting.delete(toolUseId)
    if (child) this.open.get(agentId)?.delete(toolUseId) // the helper has started, so nobody is asked about this call
    if (!c || c.parentId === agentId) return
    c.parentId = agentId
    this.announce(c)
  }

  private inFreeCookProfile(p: string): boolean {
    const f = p.replace(/\\/g, '/').toLowerCase()
    return this.profiles.some((pr) => f.includes(pr.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() + '/projects/'))
  }

  private retab(a: Agent, x: Extra, linkedParentTab?: string): boolean {
    const tab = classify(x.firstMeta ?? {}, { launched: false, linkedParentTab, home: os.homedir() })
    if (tab === a.tab) return false
    a.tab = tab
    return true
  }

  // A parent's Bash call can arrive after the cook was first seen, so retry still-unlinked cooks.
  private relinkPending(skipId: string): void {
    for (const [cid, p] of this.pendingCooks) {
      const cook = this.agents.get(cid)
      if (cid === skipId || !cook) continue
      if (this.link(cook, this.extra.get(cid)!, p.prompt, p.ts)) {
        this.pendingCooks.delete(cid)
        this.announce(cook)
      }
    }
  }

  private link(a: Agent, x: Extra, prompt: string, ts: number): boolean {
    const parent = linkFreeCook(
      { firstPrompt: prompt, startTs: ts, cwd: x.firstMeta?.cwd },
      this.calls.map((c) => ({
        sessionId: c.sessionId,
        toolUse: { input: { command: c.command } },
        ts: c.ts,
        tab: this.agents.get(c.sessionId)?.tab ?? 'home'
      })),
      this.profiles
    )
    if (!parent) return false
    a.parentId = parent
    this.retab(a, x, this.agents.get(parent)?.tab ?? 'home')
    return true
  }
}
