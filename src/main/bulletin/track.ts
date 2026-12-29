import type { Agent, AgentEvent, BulletinList, BulletinIssue } from '../../shared/types'
import { classifyUser, kitchenLine, WRAPPER } from '../../shared/user-text'
import fs from 'node:fs'
import path from 'node:path'
import { STALE_MS } from '../agents/registry'
import { BACKGROUND, saysFailed } from './evidence'
import { commandDoes, covers } from './shell'
import { hash, openStore } from './store'

const QUIET_WATCH_MS = 30 * 60_000 // the sidebar's: a watched session may never say it stopped
const SETTLE_MS = 5000 // a stop hook can beat the transcript lines it belongs to
export const FIND_MS = 60_000 // after a start, before a session not seen counts as gone
const MAX_CALLS = 2000
const MAX_UNSAVED = 100
const REOPEN_MS = 5000

const REPLY = ['yes', 'no', 'ok', 'sure', 'go', 'continue', 'thanks']
const isReply = (text: string): boolean => REPLY.includes(text.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z]/g, ''))
// a reply word, no two letters in a row in any alphabet ("1", an emoji), or a slash command
const noRequest = (text: string): boolean => isReply(text) || !/\p{L}{2}/u.test(text) || /^\/[A-Za-z][\w:-]*(\s|$)/.test(text.trim())
/** Two words or fewer, or three starting with a plain reply word. */
export function isBare(text: string): boolean {
  const w = text.trim().split(/\s+/)
  return w.length <= 2 || (w.length === 3 && isReply(text))
}

/** command -> (tool_use id -> time), emptied when the command passes */
export type Fails = Map<string, Map<string, number>>
/** The same command failed 3 times since `since` and has not passed. */
export const failing = (fails: Fails, since: number): boolean => failed(fails, since).length > 0
/** Those commands and when they failed since then, the one that failed last first. */
const failed = (fails: Fails, since: number): { command: string; times: number[] }[] =>
  [...fails]
    .map(([command, f]) => ({ command, times: [...f.values()].filter((t) => t >= since) }))
    .filter((f) => f.times.length >= 3)
    .sort((a, b) => Math.max(...b.times) - Math.max(...a.times))

// the owner's next message after the cook closed a note reopens it if it says the work is not done, at any length
const OBJECTS =
  /^(?:(?:no(?![\s-]+(?:problem|worries|rush|need)\b)|nope|wrong|still)\b|not\s+(?:working|fixed|done|right|yet|finished|there)\b|(?:it|that|this)(?:\s+is|['’]s)?\s+(?:still|not)\b|(?:(?:it|that)\s+)?(?:doesn['’]?t|does\s+not)\s+work\b|broken[\s.!]*$)/i

export function helperFiles(file: string): string[] {
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents')
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('agent-') && f.endsWith('.jsonl'))
      .map((f) => path.join(dir, f))
  } catch {
    return [] // no helpers
  }
}
/** When the session's files were last written; undefined = the session file is gone. */
function written(file: string): number | undefined {
  try {
    return Math.max(fs.statSync(file).mtimeMs, ...helperFiles(file).map((f) => fs.statSync(f).mtimeMs))
  } catch {
    return undefined
  }
}

// nothing but one slash word; with anything after it, it may be a request ("/api returns 500")
const SLASH = /^\/[A-Za-z][\w:-]*$/

/** A message the owner typed, or ticked in Kitchen. A transcript that says "human" is believed; an older one goes through classifyUser. */
export function fromOwner(e: Extract<AgentEvent, { kind: 'text' }>): boolean {
  const t = e.text.trim()
  if (e.role !== 'user' || e.meta || WRAPPER.test(t) || SLASH.test(t) || ['cook', 'chat', 'room'].includes(kitchenLine(t) ?? '')) return false
  return e.origin ? e.origin === 'human' : ['user', 'kitchen'].includes(classifyUser(t))
}
/** What the owner wrote to this chef on the Chat screen: the owner's words, but no request. */
export const ownerChat = (e: Extract<AgentEvent, { kind: 'text' }>): boolean => e.role === 'user' && !e.meta && (e.origin ?? 'human') === 'human' && kitchenLine(e.text) === 'chat'
/** After this line of a chef: is it answering the owner's chat, or the Everyone room? From that line to the next message of any other kind. */
export function inChat(was: boolean, e: AgentEvent): boolean {
  if (e.kind !== 'text' || e.role !== 'user') return was
  const line = kitchenLine(e.text)
  if (e.queued && (line === 'chat' || line === 'room')) return was // it joins a turn that has its own work
  if (ownerChat(e)) return true
  if (line === 'room' && ['human', 'plugin'].includes(e.origin ?? 'human')) return true
  return was && ((!!e.meta && !e.origin) || /^\[(Request interrupted|Image: )/.test(e.text)) // what belongs to the same turn
}
const REFUSED = /^(The user doesn't want to proceed|Permission to use .{1,2000} (has been|was) denied)/s // the owner or a rule said no: not a failure

const finished = (a: Agent): boolean => a.status === 'done' || a.status === 'failed'

export interface BulletinDeps {
  file: string
  registry: { get(id: string): Agent | undefined; all(): Agent[] }
  /** the pane is running, even if its agent is not known yet */
  owns?: (id: string) => boolean
  now?: () => number
  onChange?: () => void
}

/** A session with open notes that is not working, and since when. `file` is its transcript, `pane` the live chef started in Kitchen that holds it. `chatted`: the owner wrote to it in Chat since then. */
export type Stopped = { session: string; file: string; since: number; ended: boolean; pane?: string; chatted?: true }
export type Store = ReturnType<typeof openStore>
type Unsaved = { agent: string; tab: string; session: string; time: number; text: string; answering: boolean }
/** on = works; stopped = its chef said so; done, crashed = its process ended; gone = not found; quiet = nothing heard for long */
type Phase = 'on' | 'stopped' | 'done' | 'crashed' | 'gone' | 'quiet'

export function createBulletin({ file, registry, owns = () => false, now = Date.now, onChange = () => {} }: BulletinDeps) {
  const started = now()
  let store: ReturnType<typeof openStore> | undefined
  let locked = false // worth trying to open again
  let tried = started
  const openNow = (): void => {
    tried = now()
    try {
      store = openStore(file, started)
      locked = false
    } catch (e) {
      locked = [5, 6].includes((e as { errcode?: number }).errcode ?? 0) // SQLITE_BUSY, SQLITE_LOCKED; a damaged file is left alone
      log('[bulletin] unavailable', e)
    }
  }
  const sessionOf = new Map<string, string>() // head chef's agent id -> its transcript's session id
  const left = new Set<string>() // conversations a pane moved away from
  const statuses = new Map<string, string>() // agent -> status last seen
  const waiting = new Map<string, number>() // chef -> since when it has been waiting for the owner
  const placed = new Set<string>() // folders noted this run
  const fileOf = new Map<string, string>() // session -> its transcript, kept after a /clear
  const lastSeen = new Map<string, number>() // session -> its newest line, helpers' too
  const calls = new Map<string, { command: string; powershell: boolean }>() // tool_use id -> what it runs
  const fails = new Map<string, Fails>() // session -> failures
  const solved = new Map<string, number>() // session and command -> when it last passed, or the owner wrote
  const lastTool = new Map<string, number>() // session -> when its chef last used a tool
  const unsaved: Unsaved[] = [] // owner messages not in the file yet (it was locked)
  const chatting = new Set<string>() // sessions whose chef answers the owner's chat: talk, so no note moves and no stop counts
  const chatted = new Map<string, number>() // session -> when the owner last wrote to it in Chat
  const rested = new Map<string, number>() // session -> since when it was seen not working
  let phases = ''
  let logged = ''
  // a broken file fails every second: say each thing once
  const log = (what: string, e: unknown): void => {
    if (String(e) !== logged) console.error(what, e)
    logged = String(e)
  }

  openNow()

  // the Bulletin must never take the app down with it
  const safe = <T>(fallback: T, f: (s: NonNullable<typeof store>) => T): T => {
    try {
      return store ? f(store) : fallback
    } catch (e) {
      log('[bulletin]', e)
      return fallback
    }
  }
  const changed = (yes: unknown): boolean => {
    if (yes) onChange()
    return !!yes
  }

  function save(): void {
    if (!unsaved.length) return
    write()
    // only what could not be written is limited
    unsaved.splice(0, unsaved.length - MAX_UNSAVED > 0 ? unsaved.length - MAX_UNSAVED : 0)
  }

  function write(): void {
    safe(undefined, (s) => {
      const woken = new Set<string>()
      s.tx(() => {
        for (const m of unsaved) {
          if (m.time < s.since || s.known(m.time, m.text)) continue
          // a new message after a rest: what still says Working is over, before this one is added
          if (!woken.has(m.session) && m.time > (rested.get(m.session) ?? Infinity)) {
            s.stop(m.session)
            woken.add(m.session)
          }
          if (s.takeRequest(m.agent, m)) {
            // written on the Bulletin: a note of its own, however short, and no answer to an older one
            s.heard(m.session, m.time)
            s.add('new', { time: m.time, text: m.text }, m.session, m.tab)
            continue
          }
          const own = !!kitchenLine(m.text)
          const short = own || isBare(m.text)
          // a short reply answers the note that waits for one, before anything else
          const waiting = short && !own ? s.waiting(m.session) : undefined
          if (!own) {
            const objected = !waiting && OBJECTS.test(m.text) ? s.lastCookClose(m.session, m.time) : undefined
            s.heard(m.session, m.time) // only the next message after a close can reopen it
            if (objected) {
              s.reopen(objected, now(), false) // the owner said what is wrong: the cook may look again
              s.add(objected, { time: m.time, text: m.text }, m.session, m.tab)
              continue
            }
          }
          const open = short || m.answering ? (waiting ?? s.newest(m.session)) : undefined
          // with nothing to join, only Kitchen's own line or a short non-request is ignored: "Run tests" is a request
          s.add(open ?? (own || (short && noRequest(m.text)) ? null : 'new'), { time: m.time, text: m.text }, m.session, m.tab)
        }
      })
      // only once committed, so a failed save tries again
      for (const session of woken) rested.delete(session)
      unsaved.length = 0
      changed(true)
    })
  }

  function message(chef: Agent, e: Extract<AgentEvent, { kind: 'text' }>, session: string): void {
    const text = e.text.trim()
    if (!text || !e.ts) return
    for (const c of fails.get(session)?.keys() ?? []) solved.set(session + hash(c), e.ts)
    fails.delete(session) // the owner wrote: failures count from here
    const since = waiting.get(chef.id)
    const answering = since !== undefined && e.ts >= since
    if (answering) waiting.delete(chef.id)
    unsaved.push({ agent: chef.id, tab: chef.tab, session, time: e.ts, text, answering })
  }

  function result(e: AgentEvent, session: string): boolean {
    if (e.kind === 'tool_use' && (e.name === 'Bash' || e.name === 'PowerShell')) {
      const c = (e.input as { command?: unknown } | null)?.command
      if (typeof c === 'string') calls.set(e.id, { command: c, powershell: e.name === 'PowerShell' })
      if (calls.size > MAX_CALLS) calls.delete(calls.keys().next().value!)
      return false
    }
    if (e.kind !== 'tool_result') return false
    const call = calls.get(e.toolUseId)
    if (!call || (e.isError && REFUSED.test(e.text))) return false
    const { command, powershell } = call
    const f: Fails = fails.get(session) ?? new Map()
    fails.set(session, f)
    if (e.isError) f.set(command, (f.get(command) ?? new Map()).set(e.toolUseId, e.ts))
    else {
      // the same test written another way, or its whole suite, solves it too
      const key = (c: string): string | undefined => commandDoes(c, powershell).test
      // not when the run hides how it went: `|| true`, output sent to a file, or a start in the background
      const hidden = /\|\||>(?!&\d)|&\s*$/.test(command) || BACKGROUND.test(e.text)
      const passed = f.size && !hidden && !saysFailed(e.text) ? key(command) : undefined
      for (const c of [...f.keys()]) {
        const failed = c === command || !passed ? undefined : key(c)
        if ((c === command && !BACKGROUND.test(e.text)) || (passed && failed && (passed === failed || covers(passed, failed)))) (f.delete(c), solved.set(session + hash(c), e.ts))
      }
    }
    return true
  }

  function events(id: string, evs: AgentEvent[], session: string): void {
    const a = registry.get(id)
    const chef = a && (a.kind === 'launched' || a.kind === 'outside') ? a : undefined
    // only adopted() moves a chef to another session: late lines of the old one must not move it back
    if (chef && !sessionOf.has(id)) (sessionOf.set(id, session), changed(true))
    // the name check: late lines of a conversation the pane left must not take the new one's file
    // saved too: a session that ended before a restart is still checked
    if (chef && chef.tab !== 'Background' && path.basename(chef.filePath) === session + '.jsonl' && fileOf.get(session) !== chef.filePath)
      safe(undefined, (s) => {
        s.setFile(session, chef.filePath)
        fileOf.set(session, chef.filePath)
      })
    if (chef?.cwd && chef.tab !== 'Background' && !placed.has(chef.cwd))
      safe(undefined, (s) => {
        s.setPlace(chef.cwd!, chef.tab, now())
        placed.add(chef.cwd!)
        onChange()
      })
    let check = false
    let worked = false
    for (const e of evs) {
      // the chef went on by itself (a permission was answered): it is not waiting any more
      if (chef && (e.kind === 'tool_use' || (e.kind === 'text' && e.role === 'assistant')) && e.ts > (waiting.get(id) ?? Infinity)) waiting.delete(id)
      if (chef && e.kind === 'text' && ownerChat(e) && e.ts > (chatted.get(session) ?? 0)) chatted.set(session, e.ts)
      if (chef) inChat(chatting.has(session), e) ? chatting.add(session) : chatting.delete(session)
      if (chatting.has(session)) continue
      if (e.ts > (lastSeen.get(session) ?? 0)) lastSeen.set(session, e.ts)
      if (chef && e.kind === 'tool_use' && e.ts > (lastTool.get(session) ?? 0)) lastTool.set(session, e.ts)
      // a transcript read again after a start must not change where its issues stand
      const fresh = e.ts >= started
      if (chef && chef.tab !== 'Background' && e.kind === 'text' && fromOwner(e)) (message(chef, e, session), (check ||= fresh))
      else if (result(e, session)) check ||= fresh
      const work = e.kind === 'tool_use' || e.kind === 'tool_result' || (e.kind === 'text' && e.role === 'assistant')
      worked ||= work && e.ts > (rested.get(session) ?? Infinity)
    }
    save()
    // a message saved just now has already ended the rest
    if (worked && rested.has(session))
      safe(undefined, (s) => {
        changed(s.resume(session))
        rested.delete(session)
      })
    const f = fails.get(session)
    if (!check || !f) return
    safe(undefined, (s) => {
      for (const r of s.active(session)) {
        const state = failing(f, r.created) ? 'problem' : 'working'
        if (state !== r.state) changed(s.set(r.id, state))
      }
    })
  }

  const crewOf = (chef: Agent): Agent[] => {
    const all = registry.all()
    const crew = [chef]
    for (const c of crew) crew.push(...all.filter((a) => a.parentId === c.id && !crew.includes(a)))
    return crew
  }

  /** Worked out from the live agents each time, so a wrong guess is never saved. */
  function phase(s: NonNullable<typeof store>, session: string): Phase {
    const t = now()
    const ids = [...sessionOf].flatMap(([id, x]) => (x === session ? [id] : []))
    const chefs = ids.flatMap((id) => registry.get(id) ?? [])
    const chef = chefs.find((a) => !finished(a))
    if (!chef) {
      if (ids.some((id) => !registry.get(id) && owns(id))) return 'quiet' // a pane holds it, nothing read yet
      if (chefs.some((a) => a.status === 'failed')) return 'crashed'
      if (chefs.length) return 'done'
      return left.has(session) || t - started > FIND_MS ? 'gone' : 'on'
    }
    const crew = crewOf(chef)
    const helpers = crew.slice(1).filter((c) => c.status === 'running')
    const silent = chef.kind === 'outside' ? QUIET_WATCH_MS : STALE_MS // a watched helper may never say it stopped
    if (helpers.some((c) => t - c.lastActivity < silent)) return 'on'
    const idle = t - Math.max(s.latest(session), ...crew.map((c) => c.lastActivity))
    if (chef.status === 'idle' && idle > SETTLE_MS) return helpers.length ? 'quiet' : 'stopped'
    return chef.kind === 'outside' && idle > QUIET_WATCH_MS ? 'quiet' : 'on'
  }

  /** Every second. Saves only what is certain: a chef that said it stopped, or whose process ended. */
  function tick(): void {
    if (locked && now() - tried >= REOPEN_MS) openNow()
    save()
    safe(undefined, (s) => {
      const seen = s.sessions().map((session) => {
        const p = phase(s, session)
        if (p !== 'on' && !rested.has(session)) rested.set(session, now())
        if (p === 'stopped' || p === 'done' || p === 'crashed') changed(s.stop(session, p === 'crashed' ? 'problem' : 'stopped'))
        return [session, p]
      })
      const next = JSON.stringify(seen)
      if (next !== phases) changed(true)
      phases = next
    })
  }

  const listed = (read: (s: NonNullable<typeof store>) => BulletinIssue[]): BulletinList =>
    safe<BulletinList>({ available: false, issues: [] }, (s) => {
      const live = new Map<string, string>()
      for (const [id, session] of sessionOf) {
        const a = registry.get(id)
        if (a && !finished(a)) live.set(session, id)
      }
      const issues = read(s).map((i): BulletinIssue => {
        const p = phase(s, i.session)
        const ended = p === 'done' || p === 'gone' || p === 'crashed'
        return {
          ...i,
          ...(ended && i.verdict?.answer === 'waiting' ? { verdict: { answer: 'waiting' as const, why: 'Session ended before this was finished' } } : {}),
          state: i.state === 'working' && p !== 'on' ? (p === 'crashed' ? 'problem' : 'stopped') : i.state,
          ended,
          ...(live.has(i.session) ? { agent: live.get(i.session) } : {})
        }
      })
      return { available: true, issues }
    })

  /** For the cook: who is not working and has no question open. */
  const stopped = (): Stopped[] =>
    safe<Stopped[]>([], (s) =>
      s.sessions().flatMap((session) => {
        const p = phase(s, session)
        if (p === 'on' || unsaved.some((m) => m.session === session)) return []
        const file = fileOf.get(session) ?? s.file(session)
        if (!file) return []
        const crews = [...sessionOf].flatMap(([id, x]) => (x === session ? (registry.get(id) ?? []) : [])).filter((a) => !finished(a)).map(crewOf)
        if (crews.some((crew) => crew.some((c) => c.status === 'needs-you'))) return []
        // a running chef's helper may be in one long command: as long a silence as for a watched session
        if (crews.some((crew) => crew.slice(1).some((c) => c.status === 'running' && now() - c.lastActivity < QUIET_WATCH_MS))) return []
        let seen = lastSeen.get(session)
        if (seen === undefined) {
          // not read since the start: its files say when it last did anything, and it must be long ago
          seen = written(file)
          if (seen === undefined || now() - seen < QUIET_WATCH_MS) return []
          lastSeen.set(session, seen) // old enough: not asked of the disk again
        }
        const since = Math.max(s.latest(session), seen)
        const pane = crews.find(([chef]) => chef.kind === 'launched')?.[0].id
        return [{ session, file, since, ended: p === 'done' || p === 'crashed' || p === 'gone', ...(pane ? { pane } : {}), ...((chatted.get(session) ?? 0) > since ? { chatted: true as const } : {}) }]
      })
    )

  return {
    events,
    tick,
    stopped,
    /** Did the session write anything after `time`? Not read since the start: its files say. */
    wentOn(session: string, time: number): boolean {
      const file = fileOf.get(session) ?? store?.file(session)
      return (lastSeen.get(session) ?? (file ? written(file) : undefined) ?? 0) > time
    },
    /** For helpers.ts: what keeps failing since `since`. */
    failing: (session: string, since: number): { command: string; times: number[] }[] => failed(fails.get(session) ?? new Map(), since),
    /** Did the command with this hash pass, or the owner write, since then? */
    solved: (session: string, problem: string, since: number): boolean => (solved.get(session + problem) ?? 0) >= since,
    /** The folder a session works in, also when it has just ended; undefined = not seen since the start. */
    folder: (session: string): string | undefined => [...sessionOf].flatMap(([id, x]) => (x === session ? (registry.get(id)?.cwd ?? []) : []))[0],
    /** Kitchen can type to it: started here and still running. */
    owns: (id: string): boolean => owns(id),
    lastTool: (session: string): number => lastTool.get(session) ?? 0,
    /** The open file, for check.ts; undefined while it cannot be opened. */
    store: (): Store | undefined => store,
    status(a: Agent): void {
      // only the change counts: a status stays needs-you long after the prompt was answered
      if (a.status === 'needs-you' && statuses.get(a.id) !== 'needs-you') waiting.set(a.id, now())
      statuses.set(a.id, a.status)
    },
    /** A hook from pane `launchId` says it holds session `id` (/clear, /resume, or nothing new). */
    adopted(id: string, launchId: string): void {
      const old = sessionOf.get(launchId)
      if (old === id) return
      if (id !== launchId && !owns(id)) sessionOf.delete(id)
      sessionOf.set(launchId, id)
      left.delete(id)
      waiting.delete(launchId)
      if (old) {
        left.add(old)
        rested.set(old, now())
        safe(undefined, (s) => s.stop(old))
      }
      changed(true)
    },
    /** The app is closing and takes its panes with it. */
    quit(): void {
      save()
      safe(undefined, (s) => {
        for (const [id, session] of sessionOf) if (registry.get(id)?.kind === 'launched') s.stop(session)
      })
    },
    list: (): BulletinList => listed((s) => s.list()),
    search: (query: string): BulletinList => listed((s) => s.search(query)),
    close: (id: number): boolean => changed(safe(false, (s) => s.close(id, now()))),
    reopen: (id: number): boolean => changed(safe(false, (s) => s.reopen(id, now(), true))),
    merge: (from: number, into: number): boolean => changed(safe(false, (s) => s.merge(from, into))),
    remove: (id: number): boolean => changed(safe(false, (s) => s.remove(id))),
    dispose(): void {
      safe(undefined, (s) => s.dispose())
      store = undefined
    }
  }
}
