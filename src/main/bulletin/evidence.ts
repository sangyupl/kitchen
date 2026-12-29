// What the Bulletin cook is shown: one numbered list made from a session's files. The cook gathers nothing itself.
import fs from 'node:fs'
import path from 'node:path'
import type { AgentEvent } from '../../shared/types'
import { CHAT_LINE } from '../../shared/user-text'
import { parseLine } from '../transcript/parse'
import { commandDoes, isDoc } from './shell'
import { fromOwner, helperFiles, inChat, ownerChat } from './track'

export const MAX_LIST = 40_000
// shortcut: a request whose part of the log was not read counts as lost evidence; raise if long sessions hit these
const CAPS = { chef: 30_000_000, helper: 20_000_000, total: 60_000_000 }
const PIECE = 1_000_000 // read and parsed at a time, so the app goes on and no file is held whole
const MAX_PATHS = 200

export type Request = { id: number; messages: { time: number; text: string }[] }
export type Item = { n: number; kind: 'request' | 'answer' | 'edit' | 'result'; time: number; test?: boolean; failed?: boolean; before?: boolean; report?: boolean; change?: boolean }
/** One run of one test command, in the list or not. `before`: from before the last change. */
export type TestRun = { time: number; key: string; failed: boolean; before: boolean }
/** `lost`: requests that had evidence left out. `lastEdit`: the last change that outdates a test; `changed`: the last change at all. 0 = none. */
export type Evidence = { text: string; items: Item[]; lost: Set<number>; lastEdit: number; changed: number; tests: TestRun[] }

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const HELPERS = new Set(['Agent', 'Task', 'SendMessage']) // a helper's report is an agent's word, not proof
const SKIP = new Set(['TodoWrite', 'ToolSearch', 'TaskCreate', 'TaskUpdate', 'ExitPlanMode', 'SubagentHandback']) // the agent's own notes
const OTHERS = /^mcp__(plugin_kitchen-room_room|kitchen-room|kitchen-memory)__/ // the room, the tasks and the shared memory: other agents' words

// Output that says it did not pass, whatever the exit code: a pipe or `|| true` hides that.
const FAILED_COUNT = /\b[1-9]\d* (\w+ )?(failed|failing|failures?|errors?)\b/i
const FAILED_MARK = /^error(\[|:)|^# fail [1-9]|^FAILED\b|\bFAILED \(|^[ \t]*(--- FAIL:|FAIL\b|[✗✘✕×])|^not ok\b|\berror TS\d|\bBUILD FAILED\b|\b(Failures|Errors): [1-9]|\bno tests ran\b|\bNo test files found\b|\bMissing script\b/m
// only a label for the cook: a run without one of these is not held to be failed
const PASSED = /\b[1-9]\d* (\w+ )?(passed|passing)\b|^# pass [1-9]|^OK\b|^ok\b|\bPASS\b|^[ \t]*✓|\btest result: ok\b|\bBUILD SUCCESS|\bFound 0 errors\b/m
// clear signs that a command which changes things did not work; a mere mention of errors is none
const BROKE = /^npm (ERR!|error)|^Traceback|^CONFLICT|^fatal:/m
const COLOURS = /\u001b\[[\d;]*m/g
export const BACKGROUND = /running in (the )?background|moved to the background/i

const SECRET = /(?<!process|import\.meta|Deno)\.env(\.|$)|^id_|credential|passw|service.?account|secret|token|api[-_]?keys?\b|^keys?\.txt$|kubeconfig|^auth\.json$|^\.(npmrc|netrc|pgpass)$|\.(pem|key|pfx|p12|ppk|jks|tfvars)$/i
const SECRET_FOLDER = /(^|[\\/])\.(ssh|aws|docker|kube)[\\/]/i
const MAY_BE_SECRET = /key|env|id_|credential|passw|account|secret|token|api|kube|auth|npmrc|netrc|pgpass|ssh|aws|docker|tfvars|\.(pem|key|pfx|p12|ppk|jks)/i // the quick look
const DUMPS = /(^|[;&|]\s*)(printenv\b|export\s+-p\b|env\s*($|[|>;&])|set\s*($|[|>]))|\b(gci|dir|ls|Get-ChildItem|Get-Item)\s+env:|(^|[\s\\/=])\.\w{0,4}\*/i // prints variables, or reads .e*
// Well-known shapes of keys. Each starts at a word or a fixed text, so a long run is read once.
const KEYS = [
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]{0,30}PRIVATE KEY-----|$)/g,
  /\bsk-[A-Za-z0-9_-]{16,}|\bsk_(live|test)_\w{10,}|\b(ghp|gho|ghs|ghu|github_pat)_\w{16,}|\bAKIA[0-9A-Z]{16}|\bAIza[\w-]{20,}|\bxox[abprs]-[\w-]{10,}|\bBearer\s+[\w.~+/=-]{12,}/g,
  /(?<![\w-])eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g,
  /(?<=:\/\/)[^/\s:@]{1,100}:[^/\s@]{1,200}(?=@)/g
]
// a key known by the name it is given; looked for only where such a name stands, as the search is slow
const NAMES = /passw|PASSW|Passw|SECRET|TOKEN|KEY/
const NAMED_KEYS = [
  /\b(?:[A-Z0-9_]{0,60}(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|_KEY)[A-Z0-9_]{0,60}|password)=("[^"\n]{0,200}"|[^\s"'&]{1,200})/g,
  // a value in quotes after ":" or " = ", as JSON, settings and sketches write it
  /\b(?:[A-Z0-9_]{0,60}(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|_KEY)[A-Z0-9_]{0,60}|\w{0,40}?[Pp]assword\w{0,20})["']?[ \t]{0,10}[:=][ \t]{0,10}("[^"\n]{0,200}"|'[^'\n]{0,200}')/g,
  // and without quotes, as YAML does; a type name is no value
  /^[ \t]*[\w.-]{0,40}(?:password|passwd|PASSWORD)[\w.-]{0,40}:[ \t]+(?!(?:string|number|boolean)\b)[^\s"'{}()|;,]+[ \t]*$/gm
]
export const blank = (s: string): string => (NAMES.test(s) ? [...KEYS, ...NAMED_KEYS] : KEYS).reduce((t, k) => t.replace(k, '(a key: not shown)'), s)

/** The secret-looking file named in `s`, if any. In output (`pathsOnly`) a bare word is not taken for a file. */
function secretIn(s: string, pathsOnly = false): string | undefined {
  if (!MAY_BE_SECRET.test(s)) return undefined
  for (const word of s.split(/[\s"'`=:<>|&;,()[\]{}*]+/)) {
    const w = word.replace(/(?<![.!?])[.!?]+$/, '')
    if (pathsOnly && !/[./\\]/.test(w)) continue
    const base = w.split(/[\\/]/).pop()!
    if (SECRET.test(base) || SECRET_FOLDER.test(w)) return base
  }
  return undefined
}

const LINES = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/
/** Kitchen's own lines start with "[" or "==="; every line of the log starts with "  | ", so it can pass for neither. */
const quote = (s: string): string => s.split(LINES).map((l) => '  | ' + l.replace(/\p{Cc}/gu, ' ')).join('\n')
const oneLine = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').slice(0, 200)
/** A part of a long text must not keep the whole of it in memory. */
const copy = (s: string): string => Buffer.from(s).toString()
const cut = (s: string, max: number): string => (s.length <= max ? s : copy(s.slice(0, max / 2) + '\n... (cut) ...\n' + s.slice(-max / 2)))
/** Every body goes through here: keys are blanked first, so a cut cannot leave half of one. */
const clip = (s: string, max: number): string => cut(blank(s), max)

// `time` of an edit is when it was made, of a result when it was started
type Draft = Omit<Item, 'n' | 'test'> & { head: string; body: string; id?: number; cut?: boolean; test?: string; file?: string; wrote?: number; touched?: number; doc?: boolean }
type Use = Extract<AgentEvent, { kind: 'tool_use' }>
type Result = Extract<AgentEvent, { kind: 'tool_result' }>
type Input = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const editPath = (i: Input): string => str(i.file_path) || str(i.notebook_path)

function editText(i: Input): string {
  const parts = Array.isArray(i.edits) ? (i.edits as Input[]) : [i]
  return parts.map((p) => (typeof p?.old_string === 'string' ? `replaced:\n${p.old_string}\nwith:\n${str(p.new_string)}` : str(p?.content) || str(p?.new_source))).join('\n')
}

type Call = { ts: number; name: string; file?: string; body: string; secret?: string; call: string; test?: string; early?: boolean; late?: boolean; doc?: boolean; background?: boolean }

/** A test's output says that it failed, whatever its exit code: a pipe hides that. */
export const saysFailed = (output: string): boolean => FAILED_COUNT.test(output) || FAILED_MARK.test(output)

/** What is kept of a call while its result is not there yet. */
function callOf(u: Use): Call {
  const i = (u.input ?? {}) as Input
  if (EDITS.has(u.name)) {
    const file = editPath(i)
    const secret = secretIn(file)
    return { ts: u.ts, name: u.name, file, secret, call: '', body: secret ? '(a file that usually holds secrets: not shown)' : clip(editText(i), 1500) }
  }
  const command = str(i.command)
  const does = u.name === 'Bash' || u.name === 'PowerShell' ? commandDoes(command, u.name === 'PowerShell') : undefined
  const named = secretIn(command)
  const trimmed = command.trimEnd()
  return {
    ts: u.ts,
    name: u.name,
    body: '',
    call: named ? `(names ${oneLine(named)}: command not shown)` : clip(command || str(i.file_path) || str(i.path) || str(i.glob) || str(i.description) || str(i.pattern), does && !does.test && (does.late || does.doc) ? 1500 : 300),
    secret: secretIn([command, str(i.file_path), str(i.path), str(i.glob)].join(' ')) ?? (DUMPS.test(command) ? 'environment variables or hidden files' : undefined),
    ...does,
    background: i.run_in_background === true || (trimmed.endsWith('&') && !trimmed.endsWith('&&'))
  }
}

function itemOf(u: Call, r: Result | undefined): Draft {
  const output = r ? r.text.replace(COLOURS, '') : '(no result: the call was interrupted)'
  if (u.file !== undefined) {
    // a failed edit changed nothing
    if (!r || r.isError) return { kind: 'result', time: u.ts, failed: true, head: `failed edit, nothing changed: ${oneLine(u.file)}`, body: u.secret ? u.body : clip(output, 500) }
    return { kind: 'edit', time: r.ts, file: u.file, doc: isDoc(u.file), head: `edit of ${oneLine(u.file)}`, body: u.body }
  }
  // a change made before the test of the same command is covered by it; one made after is not
  const wrote = u.late ? (r?.ts ?? u.ts) : u.early ? u.ts - 1 : undefined
  // only what runs a test or may have changed something is read for how it went: a printed document says anything
  const ran = u.test !== undefined || wrote !== undefined
  const background = u.background || (ran && BACKGROUND.test(output))
  const broke = u.test !== undefined ? saysFailed(output) : ran && (BROKE.test(output) || FAILED_MARK.test(output))
  const failed = !r || r.isError || background || broke
  const secret = u.secret ?? secretIn(output, true)
  const body = `${u.call}\n-> ${secret ? `(output not shown: it involves ${oneLine(secret)}, which usually holds secrets)` : clip(output, 1500)}`
  if (HELPERS.has(u.name)) return { kind: 'answer', time: u.ts, report: true, head: "a helper's report", body }
  const state = background ? 'started, outcome unknown' : failed ? 'failed' : u.test && !PASSED.test(output) ? 'ok, no pass count seen' : 'ok'
  // no test, and may have changed something: it can prove a change the way an edit does
  const change = !u.test && (wrote !== undefined || !!u.doc)
  const touched = u.doc ? (r?.ts ?? u.ts) : undefined
  const head = change ? `command that may have changed files, ${state}` : `${u.test ? 'test result' : 'result'} of ${oneLine(u.name)}, ${state}`
  return { kind: 'result', time: u.ts, test: u.test, failed, wrote, touched, change, head, body }
}

const messageKey = (time: number, text: string): string => `${time}\n${text.trim()}`

/** Takes the events one by one and keeps only what the list needs. `from`: the oldest open request. */
function collector(from: number) {
  const drafts: Draft[] = []
  const typed: { time: number; key: string; body: string }[] = []
  const calls = new Map<string, Call>()
  const edited = new Set<string>()
  let answer: Draft | undefined // the newest one of the turn
  let chat = false // what is said in a chat is no answer to a request
  const flush = (): void => {
    if (answer) drafts.push(answer)
    answer = undefined
  }
  return {
    edited,
    add(e: AgentEvent, helper: boolean): void {
      if (!helper) chat = inChat(chat, e)
      // the owner's side of a chat can change what was asked for; the agent's side is only talk
      if (e.ts >= from && e.kind === 'text' && !helper && ownerChat(e)) (flush(), typed.push({ time: e.ts, key: messageKey(e.ts, e.text), body: clip(e.text.trim().slice(CHAT_LINE.length), 2000) }))
      if (e.ts < from || (chat && e.kind === 'text' && !helper)) return
      if (e.kind === 'text' && !helper) {
        if (e.role === 'assistant') answer = { kind: 'answer', time: e.ts, head: "the agent's answer", body: clip(e.text, 2000) }
        else if (fromOwner(e)) (flush(), typed.push({ time: e.ts, key: messageKey(e.ts, e.text), body: clip(e.text.trim(), 2000) }))
      } else if (e.kind === 'tool_use' && !SKIP.has(e.name) && !OTHERS.test(e.name) && !e.name.endsWith('work_state_write')) {
        calls.set(e.id, callOf(e))
      } else if (e.kind === 'tool_result') {
        const u = calls.get(e.toolUseId)
        if (!u) return
        calls.delete(e.toolUseId)
        const d = itemOf(u, e)
        if (d.kind === 'edit') edited.add(d.file!)
        drafts.push(d)
      }
    },
    /** `cutAt`: something before this time was not read (0 = all was). `deleted`: messages of a note the owner deleted. */
    finish(requests: Request[], missing: ReadonlySet<string>, cutAt: number, deleted: (time: number, text: string) => boolean = () => false): Evidence {
      flush()
      for (const u of calls.values()) drafts.push(itemOf(u, undefined))
      return list(drafts, typed, requests, missing, cutAt, deleted)
    }
  }
}

function list(
  drafts: Draft[],
  typed: { time: number; key: string; body: string }[],
  requests: Request[],
  missing: ReadonlySet<string>,
  cutAt: number,
  deleted: (time: number, text: string) => boolean
): Evidence {
  const lost = new Set<number>()
  const seen = new Set(typed.map((t) => t.key))
  const asked = new Set<string>()
  for (const r of requests)
    for (const m of r.messages) {
      asked.add(messageKey(m.time, m.text))
      // cut off, or merged in from a session whose files are not the ones read
      if (!seen.has(messageKey(m.time, m.text)) || m.time < cutAt) lost.add(r.id)
      drafts.push({ kind: 'request', time: m.time, id: r.id, cut: m.text.length > 2000, head: `request ${r.id}, from the owner`, body: clip(m.text, 2000) })
    }
  for (const t of typed)
    if (!asked.has(t.key) && !deleted(t.time, t.key.slice(t.key.indexOf('\n') + 1))) drafts.push({ kind: 'request', time: t.time, head: 'the owner also wrote', body: t.body })
  drafts.sort((a, b) => a.time - b.time)

  const lastEdit = drafts.reduce((t, d) => Math.max(t, d.kind === 'edit' && !d.doc ? d.time : (d.wrote ?? 0)), 0)
  const changed = drafts.reduce((t, d) => Math.max(t, d.kind === 'edit' ? d.time : (d.touched ?? 0)), lastEdit)
  for (const d of drafts) {
    if (d.kind === 'edit' && lookable(d.file!)) d.head += missing.has(d.file!) ? ' (the file is gone now)' : ' (exists)'
    if (d.kind !== 'result') continue
    d.before = d.time <= lastEdit
    // a command that may have changed files can prove its own change, so it is only told what followed
    if (d.change) d.head += changed > (d.wrote ?? d.touched!) ? ', other changes came after it' : ''
    else if (lastEdit) d.head += d.before ? ', BEFORE the last edit' : `, after the last ${changed > d.time ? 'code ' : ''}edit`
  }
  const tests = drafts.flatMap((d) => (d.test ? [{ time: d.time, key: d.test, failed: !!d.failed, before: !!d.before }] : []))

  // too long: shorten, then leave out, oldest first and what proves least first
  const size = (d: Draft): number => d.head.length + (d.body ? quote(d.body).length : 0) + 12
  let total = drafts.reduce((n, d) => n + size(d), 0)
  const room = MAX_LIST - 500
  const out = new Set<Draft>()
  const short = new Set<Draft>()
  const bare = new Set<Draft>()
  const shrink = (pick: (d: Draft) => boolean, to: ((d: Draft) => string) | null, marked: Set<Draft>): void => {
    for (const d of drafts) {
      if (total <= room) return
      if (out.has(d) || !pick(d)) continue
      const was = size(d)
      if (to) d.body = to(d)
      total += (to ? size(d) : 0) - was
      marked.add(d)
    }
  }
  // the last answer of each request's turn, and the session's last
  const answers = drafts.filter((d) => d.kind === 'answer' && !d.report) // a helper's report is not the agent's answer
  const needed = new Set([answers.at(-1), ...requests.map((r) => answers.find((a) => a.time >= r.messages.at(-1)!.time))])
  const edit = (d: Draft): boolean => d.kind === 'edit' || !!d.change
  shrink((d) => edit(d) && d.body.length > 400, (d) => cut(d.body, 400), short)
  // a command that changed files is not "from before the last edit": it is one
  const old = (d: Draft): boolean => d.kind === 'result' && !!d.before && !d.change && d.wrote === undefined
  shrink(old, null, out)
  shrink((d) => d.kind === 'result' && !d.change && !d.test && !d.failed, null, out)
  shrink(edit, () => '', bare)
  shrink((d) => d.kind === 'answer' && !needed.has(d), null, out)
  shrink((d) => d.kind === 'result' || d.kind === 'edit', null, out) // together, so only the oldest requests pay
  shrink((d) => d.kind === 'answer', null, out)
  shrink((d) => d.kind === 'request' && d.id === undefined, null, out)
  shrink((d) => d.kind === 'request', null, out)

  // lost: only what still matters and did not fit
  let gone = 0
  for (const d of out) {
    if (edit(d) || (d.kind === 'result' && !old(d) && (d.test || d.failed)) || (d.kind === 'answer' && d === answers.at(-1))) gone = Math.max(gone, d.time)
    else if (d.kind === 'answer' && needed.has(d))
      for (const r of requests) if (answers.find((a) => a.time >= r.messages.at(-1)!.time) === d) lost.add(r.id)
  }
  for (const r of requests) if (r.messages.some((m) => m.time <= gone)) lost.add(r.id)
  for (const d of drafts) if (d.id !== undefined && (d.cut || out.has(d))) lost.add(d.id)

  const items: Item[] = []
  const lines: string[] = []
  for (const d of drafts) {
    if (out.has(d)) continue
    const n = items.length + 1
    items.push({ n, kind: d.kind, time: d.time, ...(d.test ? { test: true } : {}), ...(d.failed ? { failed: true } : {}), ...(d.before === undefined ? {} : { before: d.before }), ...(d.report ? { report: true } : {}), ...(d.change ? { change: true } : {}) })
    lines.push(`[${n}] ${d.head}${d.body ? '\n' + quote(d.body) : ''}`)
  }
  const count = (set: Set<Draft>, pick: (d: Draft) => boolean, what: string): string[] => {
    const n = [...set].filter(pick).length
    return n ? [`${n} ${what}`] : []
  }
  const done = [
    ...count(short, (d) => !bare.has(d) && !out.has(d), 'edits shortened'),
    ...count(bare, (d) => !out.has(d), 'edits cut to their first line'),
    ...count(out, old, 'results from before the last edit left out'),
    ...count(out, (d) => !old(d), 'other entries left out')
  ]
  if (done.length) lines.push(`=== to keep this short: ${done.join(', ')} ===`)
  lines.push(cutAt ? '=== older lines of the session were not read ===' : '=== end of the log ===')
  return { text: lines.join('\n'), items, lost, lastEdit, changed, tests }
}

/** Events in, list out. `chef` and `helpers` hold what was read since the oldest request. */
export function buildEvidence(requests: Request[], chef: AgentEvent[], helpers: AgentEvent[], missing: ReadonlySet<string>, cutAt: number): Evidence {
  const c = collector(oldest(requests))
  for (const e of chef) c.add(e, false)
  for (const e of helpers) c.add(e, true)
  return c.finish(requests, missing, cutAt)
}

const oldest = (requests: Request[]): number => Math.min(...requests.flatMap((r) => r.messages.map((m) => m.time)))

/** The time of the first whole line at `pos`; 0 = none found there. */
async function timeAt(fh: fs.promises.FileHandle, pos: number, size: number): Promise<number> {
  const buf = Buffer.alloc(Math.min(PIECE, size - pos))
  await fh.read(buf, 0, buf.length, pos)
  const start = pos ? buf.indexOf(0x0a) + 1 : 0
  if (pos && !start) return 0
  for (const line of buf.subarray(start).toString('utf8').split('\n', 50)) {
    const t = parseLine(line)[0]?.ts
    if (t) return t
  }
  return 0
}

/**
 * Steps back until a line older than `from`, then reads forward from there, a piece at a time.
 * `cut`: the first time read, when `cap` stopped the search before that; else 0.
 */
async function readFile(file: string, from: number, cap: number, add: (e: AgentEvent) => void): Promise<{ cut: number; read: number }> {
  const fh = await fs.promises.open(file, 'r')
  try {
    const size = (await fh.stat()).size
    const floor = Math.max(0, size - cap)
    let pos = size
    let reached = false
    while (pos > floor && !reached) {
      pos = Math.max(floor, pos - PIECE)
      const t = await timeAt(fh, pos, size)
      reached = t > 0 && t < from
    }
    let first = 0
    let partial = pos > 0 // the line `pos` falls into
    let rest: Buffer[] = []
    const take = (bytes: Buffer): void => {
      const lines = bytes.toString('utf8').split('\n')
      if (partial) (lines.shift(), (partial = false))
      for (const line of lines)
        if (line.trim())
          for (const e of parseLine(line)) {
            first ||= e.ts
            add(e)
          }
    }
    for (let at = pos; at < size; ) {
      const buf = Buffer.alloc(Math.min(PIECE, size - at))
      const { bytesRead } = await fh.read(buf, 0, buf.length, at)
      if (!bytesRead) break
      at += bytesRead
      const piece = buf.subarray(0, bytesRead)
      const end = piece.lastIndexOf(0x0a)
      if (end < 0) rest.push(piece)
      else {
        take(Buffer.concat([...rest, piece.subarray(0, end)]))
        rest = [piece.subarray(end + 1)]
      }
      await new Promise(setImmediate) // the main process goes on
    }
    take(Buffer.concat(rest))
    return { cut: reached || !pos ? 0 : first || Infinity, read: size - pos }
  } finally {
    await fh.close()
  }
}

/**
 * The session's own events and its helpers', handed to `add` in file order. Throws if the session file cannot be read.
 * Returns the time before which something was not read (0 = all was): only older requests are concerned.
 */
export async function readSession(file: string, from: number, add: (e: AgentEvent, helper: boolean) => void, caps = CAPS): Promise<number> {
  const main = await readFile(file, from, caps.chef, (e) => add(e, false))
  let cutAt = main.cut
  let room = caps.total - main.read
  const recent: { f: string; t: number }[] = []
  for (const f of helperFiles(file)) {
    const t = (await fs.promises.stat(f)).mtimeMs
    if (t >= from) recent.push({ f, t })
  }
  // newest first: what does not fit is the oldest, and ends before the newer requests
  for (const { f, t } of recent.sort((a, b) => b.t - a.t)) {
    if (room <= 0) {
      cutAt = Math.max(cutAt, t)
      continue
    }
    const h = await readFile(f, from, Math.min(caps.helper, room), (e) => add(e, true))
    cutAt = Math.max(cutAt, h.cut)
    room -= h.read
  }
  return cutAt
}

// two slashes of either kind name a server, and Windows would contact it
const lookable = (f: string): boolean => path.isAbsolute(f) && !/^[\\/]{2}/.test(f)

/** Reads the session's files and builds the list for `requests`. */
export async function gather(file: string, requests: Request[], deleted?: (time: number, text: string) => boolean): Promise<Evidence> {
  const c = collector(oldest(requests))
  const cutAt = await readSession(file, oldest(requests), c.add)
  const missing = new Set<string>()
  for (const f of [...c.edited].slice(0, MAX_PATHS))
    if (lookable(f)) await fs.promises.access(f).catch(() => missing.add(f))
  return c.finish(requests, missing, cutAt, deleted)
}

/** Changes when any of the session's files does. */
export function fingerprint(file: string): string {
  return [file, ...helperFiles(file)]
    .map((f) => {
      try {
        return `${f}:${fs.statSync(f).size}`
      } catch {
        return `${f}:gone`
      }
    })
    .join('|')
}
