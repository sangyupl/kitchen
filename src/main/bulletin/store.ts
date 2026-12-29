import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BulletinIssue, BulletinRequest, BulletinState, CookAnswer } from '../../shared/types'

export type Row = { id: number; session: string; state: BulletinState; created: number }
type Msg = { time: number; text: string }
/** One helper. `problem` = the hash of the command that kept failing, '' = the session crashed. `sent` = typed or copied, 0 = not. `auto`: it started by itself. */
export type Help = { id: number; issue: number; session: string; problem: string; command: string; time: number; sent: number; state: 'working' | 'answered' | 'copied' | 'failed'; cause: string; fix: string; face: number; auto: number }
export type Request = Omit<BulletinRequest, 'wait'>

export const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
const bare = (t: string): string => t.replace(/[\s\p{Cc}]+/gu, '') // a terminal takes line breaks as spaces
const esc = (w: string): string => '%' + w.replace(/[\\%_]/g, '\\$&') + '%'

/** Throws if the file is damaged or locked. */
export function openStore(file: string, now: number) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  const all = <T>(sql: string, ...a: (string | number | null)[]): T[] => db.prepare(sql).all(...a) as unknown as T[]
  const run = (sql: string, ...a: (string | number | null)[]): number => Number(db.prepare(sql).run(...a).changes)
  const tx = <T>(f: () => T): T => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const r = f()
      db.exec('COMMIT')
      return r
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  let since: number // when the Bulletin first ran: older messages are never read
  try {
    db.exec('PRAGMA busy_timeout=500') // the main process waits this long at most
    db.exec('PRAGMA secure_delete=ON') // deleted text is overwritten, not just unlinked
    db.exec(`CREATE TABLE IF NOT EXISTS issues(id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, project TEXT, state TEXT, created INTEGER, closed INTEGER);
      CREATE TABLE IF NOT EXISTS messages(issue INTEGER, time INTEGER, hash TEXT, text TEXT, UNIQUE(time, hash));
      CREATE INDEX IF NOT EXISTS messages_issue ON messages(issue);
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value INTEGER);
      CREATE TABLE IF NOT EXISTS checks(issue INTEGER, time INTEGER, answer TEXT, why TEXT);
      CREATE INDEX IF NOT EXISTS checks_issue ON checks(issue);
      CREATE TABLE IF NOT EXISTS files(session TEXT PRIMARY KEY, path TEXT);
      CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT, folder TEXT, text TEXT, created INTEGER, state TEXT, agent TEXT, sent INTEGER, why TEXT);
      CREATE TABLE IF NOT EXISTS helps(id INTEGER PRIMARY KEY AUTOINCREMENT, issue INTEGER, session TEXT, problem TEXT, command TEXT, time INTEGER, sent INTEGER, state TEXT, cause TEXT, fix TEXT, face INTEGER, auto INTEGER);
      CREATE TABLE IF NOT EXISTS places(folder TEXT PRIMARY KEY COLLATE NOCASE, project TEXT, seen INTEGER)`)
    run("UPDATE helps SET state = 'failed' WHERE state = 'working'") // it ended with Kitchen, and is not started again
    // no pane outlives Kitchen. The agent stays: its log may still show that it read the text
    run("UPDATE requests SET why = CASE state WHEN 'queued' THEN 'Kitchen closed before this was sent.' ELSE 'Kitchen closed before its chef was seen reading this. Look there before you send it again.' END, state = 'kept' WHERE state IN ('queued','typed','starting')")
    run("INSERT OR IGNORE INTO meta VALUES('first_run', ?)", now)
    since = all<{ value: number }>("SELECT value FROM meta WHERE key = 'first_run'")[0].value
  } catch (e) {
    db.close()
    throw e
  }

  // checks.answer: a CookAnswer = shown. Never shown: '' running, 'failed' once (retry due), 'stopped', 'discarded'.
  // Also 'unchecked' (failed twice, a call) and 'skipped' (daily limit, no call), both shown as 'not checked';
  // 'closed' marks the cook's close (time = issues.closed); 'reopened' = the owner's from now on.
  // 'heard' = the owner wrote after that close; 'unseen' = evidence was lost, so no call was made ("cannot tell").
  // 'sent back' = its missing part was typed to its chef.
  // A message row with issue 0 belonged to a deleted note.
  const SHOWN = "('finished','answered','not finished','waiting','cannot tell','unchecked','skipped','unseen')"
  const NO_CALL = "('skipped','closed','reopened','heard','unseen','sent back')"
  const LOOKED = `(SELECT max(time) FROM checks WHERE issue = issues.id AND answer IN ${SHOWN})`
  const IS_BACK = `EXISTS(SELECT 1 FROM checks WHERE issue = issues.id AND answer = 'sent back' AND time > COALESCE(${LOOKED}, 0))`
  const mark = (issue: number, time: number, answer: string): number => run("INSERT INTO checks VALUES(?,?,?,'')", issue, time, answer)
  const stampAt = (at: number): number => Math.max(at, (all<{ t: number | null }>('SELECT max(time) AS t FROM checks')[0].t ?? 0) + 1)
  const verdict = (id: number, after: number): BulletinIssue['verdict'] => {
    const v = all<{ answer: string; why: string }>(`SELECT answer, why FROM checks WHERE issue = ? AND time >= ? AND answer IN ${SHOWN}
        AND time > COALESCE((SELECT max(time) FROM checks WHERE issue = ? AND answer = 'reopened'), -1) ORDER BY time DESC, rowid DESC LIMIT 1`, id, after, id)[0]
    if (!v) return undefined
    const not = v.answer === 'unchecked' || v.answer === 'skipped'
    return { answer: (not ? 'not checked' : v.answer === 'unseen' ? 'cannot tell' : v.answer) as CookAnswer, why: not ? v.why || 'Not checked' : v.why }
  }

  const issues = (where: string, ...a: (string | number)[]): BulletinIssue[] =>
    all<Omit<BulletinIssue, 'messages' | 'ended' | 'closed'> & { closed: number | null }>(`SELECT id, session, project, state, created, closed FROM issues WHERE ${where}`, ...a).map(
      ({ closed, ...r }) => {
        const messages = all<Msg>('SELECT time, text FROM messages WHERE issue = ? ORDER BY time, rowid', r.id).map((m) => ({ ...m }))
        const v = verdict(r.id, messages.at(-1)?.time ?? 0)
        const cook = closed !== null && all("SELECT 1 FROM checks WHERE issue = ? AND time = ? AND answer = 'closed'", r.id, closed).length > 0
        return {
          ...r,
          ended: false, // worked out by track.ts, never saved
          ...(closed === null ? {} : { closed, closedBy: cook ? ('cook' as const) : ('owner' as const) }),
          messages,
          ...(v ? { verdict: v } : {})
        }
      }
    )

  return {
    since,
    /** One transaction: a batch of messages is all saved or all kept for another try. */
    tx,
    known: (time: number, text: string): boolean => all('SELECT 1 FROM messages WHERE time = ? AND hash = ?', time, hash(text)).length > 0,
    newest: (session: string): number | undefined =>
      all<{ id: number }>("SELECT id FROM issues WHERE session = ? AND state != 'closed' ORDER BY created DESC, id DESC LIMIT 1", session)[0]?.id,
    /** `issue` null: a message that was read and ignored, remembered so it stays ignored; 'new' starts an issue. */
    add(issue: number | 'new' | null, m: Msg, session: string, project: string): void {
      let id = issue
      if (id === 'new')
        id = Number(db.prepare("INSERT INTO issues(session, project, state, created) VALUES(?,?,'working',?)").run(session, project, m.time).lastInsertRowid)
      else if (id !== null) run("UPDATE issues SET state = 'working' WHERE id = ?", id)
      // the owner wrote again: the session's problems are over
      if (id !== null) run("UPDATE issues SET state = 'working' WHERE session = ? AND state = 'problem'", session)
      run('INSERT INTO messages VALUES(?,?,?,?)', id, m.time, hash(m.text), id === null ? '' : m.text)
    },
    /** Sessions with an open issue. */
    sessions: (): string[] => all<{ session: string }>("SELECT DISTINCT session FROM issues WHERE state != 'closed'").map((r) => r.session),
    active: (session: string): Row[] => all<Row>("SELECT * FROM issues WHERE session = ? AND state IN ('working','problem')", session),
    latest: (session: string): number =>
      all<{ t: number | null }>('SELECT max(time) AS t FROM messages JOIN issues ON issues.id = messages.issue WHERE session = ?', session)[0]?.t ?? 0,
    set: (id: number, state: BulletinState): boolean => run('UPDATE issues SET state = ? WHERE id = ?', state, id) > 0,
    /** The chef works again: the newest open issue and those sent back go to Working, others are Stopped. A Problem stays. */
    resume(session: string): number {
      const id = this.newest(session) ?? 0
      return (
        run(`UPDATE issues SET state = 'stopped' WHERE session = ? AND state = 'working' AND id != ? AND NOT ${IS_BACK}`, session, id) +
        run(`UPDATE issues SET state = 'working' WHERE session = ? AND state = 'stopped' AND (id = ? OR ${IS_BACK})`, session, id)
      )
    },
    /** The session's Working issues; a Problem stays a Problem. */
    stop: (session: string, to: 'stopped' | 'problem' = 'stopped'): number =>
      run("UPDATE issues SET state = ? WHERE session = ? AND state = 'working'", to, session),
    list: (): BulletinIssue[] => issues("state != 'closed' ORDER BY created, id"),
    search: (query: string): BulletinIssue[] => {
      const words = query.split(/\s+/).filter(Boolean)
      const where = words.map(() => " AND EXISTS(SELECT 1 FROM messages WHERE issue = issues.id AND text LIKE ? ESCAPE '\\')").join('')
      return issues(`state = 'closed'${where} ORDER BY closed DESC, id DESC LIMIT 200`, ...words.map(esc))
    },
    close: (id: number, at: number): boolean => run("UPDATE issues SET state = 'closed', closed = ? WHERE id = ? AND state != 'closed'", at, id) > 0,
    /** `keep`: with the Reopen button, so the cook leaves it alone from now on. */
    reopen(id: number, at: number, keep: boolean): boolean {
      const done = run("UPDATE issues SET state = 'stopped', closed = NULL WHERE id = ? AND state = 'closed'", id) > 0
      if (done && keep) mark(id, at, 'reopened')
      return done
    },
    /** The note the cook closed last, if the owner has not written in this session since. */
    lastCookClose: (session: string, before: number): number | undefined =>
      all<{ id: number }>(
        `SELECT i.id FROM issues i JOIN checks c ON c.issue = i.id AND c.time = i.closed AND c.answer = 'closed'
         WHERE i.session = ? AND i.closed < ? AND NOT EXISTS(SELECT 1 FROM checks WHERE issue = i.id AND answer = 'heard' AND time > i.closed)
         ORDER BY i.closed DESC, i.created DESC LIMIT 1`,
        session,
        before
      )[0]?.id,
    /** The owner wrote: every note the cook closed before that has had its chance. */
    heard: (session: string, at: number): void =>
      void run(
        `INSERT INTO checks SELECT i.id, ?, 'heard', '' FROM issues i JOIN checks c ON c.issue = i.id AND c.time = i.closed AND c.answer = 'closed'
         WHERE i.session = ? AND i.closed < ? AND NOT EXISTS(SELECT 1 FROM checks WHERE issue = i.id AND answer = 'heard' AND time > i.closed)`,
        at,
        session,
        at
      ),
    /** The open note the cook says waits for the owner. */
    waiting: (session: string): number | undefined => issues("session = ? AND state != 'closed' ORDER BY created DESC, id DESC", session).find((i) => i.verdict?.answer === 'waiting')?.id,
    file: (session: string): string | undefined => all<{ path: string }>('SELECT path FROM files WHERE session = ?', session)[0]?.path,
    setFile: (session: string, path: string): void => void run('INSERT OR REPLACE INTO files VALUES(?,?)', session, path),
    /** The message belonged to a note the owner deleted. */
    deleted: (time: number, text: string): boolean => all('SELECT 1 FROM messages WHERE time = ? AND hash = ? AND issue = 0', time, hash(text)).length > 0,
    /** Open notes of a session the cook may judge. */
    askable: (session: string): BulletinIssue[] =>
      issues("session = ? AND state != 'closed' AND NOT EXISTS(SELECT 1 FROM checks WHERE issue = issues.id AND answer = 'reopened') ORDER BY created, id", session).filter(
        (i) => i.verdict?.answer !== 'cannot tell'
      ),
    /** The newest look at this session, not counting one that was stopped half way. */
    lastCheck: (session: string): { time: number; answer: string } | undefined =>
      all<{ time: number; answer: string }>(
        "SELECT time, answer FROM checks JOIN issues ON issues.id = checks.issue WHERE session = ? AND answer NOT IN ('closed','reopened','stopped','heard','sent back') ORDER BY time DESC LIMIT 1",
        session
      )[0],
    /** When the cook last looked at this note. */
    checkedAt: (issue: number): number => all<{ t: number | null }>(`SELECT max(time) AS t FROM checks WHERE issue = ? AND answer IN ${SHOWN}`, issue)[0].t ?? 0,
    /** How often the note went back to its chef, and whether that was after the cook's last look. */
    back: (issue: number): { n: number; gone: boolean } => ({
      n: all<{ n: number }>("SELECT count(*) AS n FROM checks WHERE issue = ? AND answer = 'sent back'", issue)[0].n,
      gone: all(`SELECT 1 FROM issues WHERE id = ? AND ${IS_BACK}`, issue).length > 0
    }),
    sentBack: (ids: number[], at: number): void =>
      tx(() => {
        const stamp = stampAt(at)
        for (const id of ids) mark(id, stamp, 'sent back')
      }),
    /** Calls made since `from`, for all notes or for one. */
    calls: (from: number, issue = 0): number => all<{ n: number }>(`SELECT count(DISTINCT time) AS n FROM checks WHERE time >= ? AND answer NOT IN ${NO_CALL} AND ? IN (0, issue)`, from, issue)[0].n,
    cookClosed: (from: number): number =>
      all<{ n: number }>("SELECT count(*) AS n FROM issues i JOIN checks c ON c.issue = i.id AND c.time = i.closed AND c.answer = 'closed' WHERE i.closed >= ?", from)[0].n,
    /** One row per note; the returned stamp is that call's own. */
    begin(ids: number[], at: number, answer: '' | 'skipped' = ''): number {
      return tx(() => {
        const stamp = stampAt(at)
        for (const id of ids) mark(id, stamp, answer)
        return stamp
      })
    },
    finish: (id: number, stamp: number, answer: string, why = ''): number => run("UPDATE checks SET answer = ?, why = ? WHERE issue = ? AND time = ? AND answer != 'closed'", answer, why, id, stamp),
    cookClose(id: number, at: number): boolean {
      const done = run("UPDATE issues SET state = 'closed', closed = ? WHERE id = ? AND state != 'closed'", at, id) > 0
      if (done) mark(id, at, 'closed')
      return done
    },
    /** Both open. The target keeps its session, and takes the earlier start and the livelier state. */
    merge(from: number, into: number): boolean {
      return tx(() => {
        const [a, b] = [from, into].map((id) => all<Row>("SELECT * FROM issues WHERE id = ? AND state != 'closed'", id)[0])
        if (!a || !b || from === into) return false
        const state = [a.state, b.state].includes('problem') ? 'problem' : [a.state, b.state].includes('working') ? 'working' : 'stopped'
        run('UPDATE issues SET state = ?, created = ? WHERE id = ?', state, Math.min(a.created, b.created), into)
        run('UPDATE messages SET issue = ? WHERE issue = ?', into, from)
        run('UPDATE checks SET issue = ? WHERE issue = ?', into, from)
        run('UPDATE helps SET issue = ? WHERE issue = ?', into, from)
        run('DELETE FROM issues WHERE id = ?', from)
        return true
      })
    },
    /** The text goes for good; time and hash stay so it is never read again. */
    remove(id: number): boolean {
      return tx(() => {
        run("UPDATE messages SET issue = 0, text = '' WHERE issue = ?", id)
        run("UPDATE checks SET why = '' WHERE issue = ?", id) // the row stays: it counts toward the day's limit
        run("UPDATE helps SET issue = 0, command = '', cause = '', fix = '' WHERE issue = ?", id) // this one too
        return run('DELETE FROM issues WHERE id = ?', id) > 0
      })
    },
    problems: (): boolean => all("SELECT 1 FROM issues WHERE state = 'problem' LIMIT 1").length > 0,
    /** Helpers for this session's problems since `from`, newest first. */
    helps: (session: string, from: number): Help[] => all<Help>('SELECT * FROM helps WHERE session = ? AND time >= ? ORDER BY id DESC', session, from).map((h) => ({ ...h })),
    helpsRunning: (): Help[] => all<Help>("SELECT * FROM helps WHERE state = 'working' ORDER BY id").map((h) => ({ ...h })),
    helpsSince: (from: number): number => all<{ n: number }>('SELECT count(*) AS n FROM helps WHERE time >= ?', from)[0].n,
    startHelp: (h: Pick<Help, 'issue' | 'session' | 'problem' | 'command' | 'face' | 'auto'>, at: number): number =>
      Number(db.prepare("INSERT INTO helps(issue, session, problem, command, time, sent, state, cause, fix, face, auto) VALUES(?,?,?,?,?,0,'working','','',?,?)").run(h.issue, h.session, h.problem, h.command, at, h.face, h.auto).lastInsertRowid),
    /** Nothing is kept for a note that was deleted meanwhile. */
    endHelp: (id: number, state: 'answered' | 'failed', cause = '', fix = ''): number => run("UPDATE helps SET state = ?, cause = ?, fix = ? WHERE id = ? AND issue != 0 AND state = 'working'", state, cause, fix, id) || run('UPDATE helps SET state = ? WHERE id = ?', state, id),
    helpSent: (id: number, at: number, state: 'answered' | 'copied' = 'answered'): number => run('UPDATE helps SET sent = ?, state = ? WHERE id = ? AND sent = 0', at, state, id),
    requests: (): Request[] => all<Request>('SELECT id, project, folder, text, created, state, agent, why FROM requests ORDER BY created, id').map((r) => ({ ...r })),
    /** Written or changed by the owner; nobody has it. */
    keepRequest(r: { id?: number; project: string; folder: string; text: string }, at: number): number {
      if (r.id === undefined)
        return Number(db.prepare("INSERT INTO requests(project, folder, text, created, state, agent, sent, why) VALUES(?,?,?,?,'kept','',0,'')").run(r.project, r.folder, r.text, at).lastInsertRowid)
      run("UPDATE requests SET project = ?, folder = ?, text = ?, state = 'kept', agent = '', sent = 0, why = '' WHERE id = ?", r.project, r.folder, r.text, r.id)
      return r.id
    },
    sendRequest: (id: number, state: BulletinRequest['state'], agent: string, at: number): number => run("UPDATE requests SET state = ?, agent = ?, sent = ?, why = '' WHERE id = ?", state, agent, at, id),
    requestTyped: (id: number): number => run("UPDATE requests SET state = 'typed' WHERE id = ? AND state = 'queued'", id),
    /** Not sent, or not seen to be. The agent stays, as above. */
    requestFailed: (id: number, why: string): number => run("UPDATE requests SET state = 'kept', why = ? WHERE id = ? AND state != 'kept'", why, id),
    dropRequest: (id: number): boolean => run('DELETE FROM requests WHERE id = ?', id) > 0,
    /** The owner's message `m` in this chef's log is a request from the Bulletin: its row goes, the note takes over. */
    takeRequest(agent: string, m: Msg): boolean {
      const r = all<{ id: number; text: string }>('SELECT id, text FROM requests WHERE agent = ? AND sent <= ? ORDER BY sent', agent, m.time).find((x) => bare(x.text) === bare(m.text))
      return !!r && this.dropRequest(r.id)
    },
    /** The newest ones, and every folder a kept request belongs to. */
    places: (): { folder: string; project: string }[] => all<{ folder: string; project: string }>('SELECT folder, project FROM places WHERE folder IN (SELECT folder FROM places ORDER BY seen DESC LIMIT 30) OR folder IN (SELECT folder FROM requests) ORDER BY seen DESC').map((p) => ({ ...p })),
    setPlace: (folder: string, project: string, at: number): void => void run('INSERT OR REPLACE INTO places VALUES(?,?,?)', folder, project, at),
    dispose: (): void => db.close()
  }
}
