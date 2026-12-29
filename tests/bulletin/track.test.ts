import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createBulletin, fromOwner, inChat, isBare } from '../../src/main/bulletin/track'
import { Registry } from '../../src/main/agents/registry'
import { CHAT_LINE, COOK_LINE, ROOM_LINE } from '../../src/shared/user-text'
import { parseLine } from '../../src/main/transcript/parse'
import type { Agent, AgentEvent } from '../../src/shared/types'

const T = 1_000_000
let dir: string
let now: number
let agents: Map<string, Agent>
const registry = { get: (id: string) => agents.get(id), all: () => [...agents.values()] }
const open = () => createBulletin({ file: path.join(dir, 'bulletin.db'), registry, now: () => now })
const agent = (id: string, o: Partial<Agent> = {}): Agent => {
  const a: Agent = { id, kind: 'launched', steerable: true, title: id, tab: 'site', status: 'running', filePath: '', lastActivity: now, ...o }
  agents.set(id, a)
  return a
}
const say = (text: string, ts = now, o: object = {}): AgentEvent => ({ kind: 'text', role: 'user', text, ts, ...o })
const run = (id: string, ok: boolean, command = 'npm test', name = 'Bash'): AgentEvent[] => [
  { kind: 'tool_use', id, name, input: { command }, ts: ++now },
  { kind: 'tool_result', toolUseId: id, text: '', isError: !ok, ts: ++now }
]
const texts = (b: ReturnType<typeof open>) => b.list().issues.map((i) => i.messages.map((m) => m.text))
const states = (b: ReturnType<typeof open>) => b.list().issues.map((i) => i.state)

let b: ReturnType<typeof open>
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bul-'))
  now = T
  agents = new Map()
  agent('s')
  b = open()
  now += 10
})
afterEach(() => (b.dispose(), fs.rmSync(dir, { recursive: true, force: true })))
const send = (text: string, o: object = {}, id = 's', session = id) => b.events(id, [say(text, ++now, o)], session)

describe('Bulletin', () => {
  it('knows a bare reply from a request', () => {
    for (const t of ['yes', 'Do it', 'ok, go ahead', 'thanks so much']) expect(isBare(t), t).toBe(true)
    for (const t of ['Fix the login bug', 'Ok, now add dark mode', 'please fix this']) expect(isBare(t), t).toBe(false)
    // with nothing open, only a short reply is dropped: a short request is a note
    send('ok thanks')
    for (const t of ['1', '👍', 'y', '/model opus']) send(t, { origin: 'human' })
    send('Fix login')
    send('Run tests')
    expect(texts(b)).toEqual([['Fix login', 'Run tests']])
    send('1') // a short message still joins an open note
    expect(texts(b)).toEqual([['Fix login', 'Run tests', '1']])
    b.close(b.list().issues[0].id)
    send('修复登录', { origin: 'human' })
    expect(texts(b)).toEqual([['修复登录']])
  })

  it('a chat with the chef is no note, no answer to one, and moves none', () => {
    const talk = (text: string): void => {
      agents.get('s')!.status = 'running'
      send(CHAT_LINE + text, { origin: 'human' })
      b.events('s', [...run('c' + now, true, 'git status'), { kind: 'text', role: 'assistant', text: 'All fine.', ts: ++now }], 's')
      Object.assign(agents.get('s')!, { status: 'idle', lastActivity: now })
      now += 6000
      b.tick()
    }
    agent('s', { filePath: path.join(dir, 's.jsonl') })
    talk('How is it going?')
    expect(texts(b)).toEqual([])
    send('Fix the login bug', { origin: 'human' })
    b.events('s', run('w', true), 's')
    Object.assign(agents.get('s')!, { status: 'idle', lastActivity: now })
    now += 6000
    b.tick()
    const before = b.stopped()
    const note = b.list().issues
    expect(states(b)).toEqual(['stopped'])
    talk('yes, go ahead')
    expect(b.list().issues).toEqual(note) // not a reply either, and the note stands where it stood
    expect(b.stopped()).toEqual(before.map((x) => ({ ...x, chatted: true }))) // no new stop: nothing for the cook to pay for
    // what comes after the chat is work again
    agents.get('s')!.status = 'running'
    b.events('s', [say('<task-notification>', ++now, { origin: 'task-notification' }), ...run('x', true)], 's')
    expect(states(b)).toEqual(['working'])
  })

  it('a wake from the Everyone room is not the owner’s word, and what comes of it moves no note', () => {
    agent('s', { filePath: path.join(dir, 's.jsonl') })
    const rest = (): void => {
      Object.assign(agents.get('s')!, { status: 'idle', lastActivity: now })
      now += 6000
      b.tick()
    }
    send('Fix the login bug', { origin: 'human' })
    b.events('s', run('w', true), 's')
    rest()
    const before = [b.list().issues, b.stopped()]
    const framed = `The kitchen-room plugin sent a message:\n${ROOM_LINE}\n\nThis is how Claude Code surfaces a prompt`
    for (const [text, o] of [[ROOM_LINE, { origin: 'human' }], [ROOM_LINE, {}], [framed, { origin: 'plugin' }]] as const) {
      expect(fromOwner(say(text, now, o) as never)).toBe(false)
      agents.get('s')!.status = 'running'
      send(text, o)
      b.events('s', [...run('c' + now, true, 'git status'), { kind: 'text', role: 'assistant', text: 'I have answered.', ts: ++now }], 's')
      rest()
      expect([b.list().issues, b.stopped()]).toEqual(before)
    }
    // another session's message with the same words is no wake
    expect(inChat(false, say(ROOM_LINE, now, { origin: 'peer' }))).toBe(false)
  })

  it('what the owner types behind a room line left in the box is a request', () => {
    send(ROOM_LINE + '\nFix the login bug', { origin: 'human' })
    expect(texts(b)[0][0]).toContain('Fix the login bug')
  })

  it.each([['chat', CHAT_LINE + 'How far?'], ['the room', ROOM_LINE]])('a request typed while the chef answers %s becomes a note, and one line of it in busy work hides nothing', (_what, line) => {
    send(line, { origin: 'human' })
    send('Fix the login bug on the start page', { origin: 'human', queued: true })
    expect(texts(b)).toEqual([['Fix the login bug on the start page']])
    expect(inChat(false, say(line, now, { origin: 'human', queued: true }))).toBe(false)
  })

  it('makes issues from requests only, and joins replies', () => {
    send('yes') // nothing open: ignored
    send('Owner finished: buy screws.')
    send('Fix the login bug')
    send('yes please')
    send('Add a dark mode', { origin: 'human' })
    send('Owner approved: ship it.')
    send(COOK_LINE + 'Missing: the tests', { origin: 'human' })
    send('/clear')
    send('Say why the Owner approved: line is typed', { origin: 'human' })
    send('<command-name>/x</command-name>', { origin: 'human' })
    send('injected words here', { meta: true })
    send('from another agent entirely', { origin: 'peer' })
    agent('s/agent-a', { kind: 'subagent', parentId: 's' })
    send('task for a helper cook', {}, 's/agent-a', 's')
    agent('bg', { kind: 'outside', tab: 'Background' })
    send('a scripted background job', {}, 'bg')
    b.events('s', [say('a request with no time', 0)], 's')
    expect(texts(b)).toEqual([['Fix the login bug', 'yes please'], ['Add a dark mode', 'Owner approved: ship it.'], ['Say why the Owner approved: line is typed']])
  })

  it('joins a long answer when the chef was waiting', () => {
    send('Fix the login bug')
    agents.get('s')!.status = 'needs-you'
    b.status(agents.get('s')!)
    agents.get('s')!.status = 'running'
    send('use the second option please')
    send('and also add a footer')
    expect(texts(b)).toEqual([['Fix the login bug', 'use the second option please'], ['and also add a footer']])
  })

  it('never takes a message twice, across restarts, merge and delete', () => {
    const early = say('thanks', ++now)
    const all = [early, say('First job to do', ++now), say('Second job to do', ++now), say('Third job to do', ++now)]
    b.events('s', all, 's')
    const [a, c, d] = b.list().issues.map((i) => i.id)
    expect(b.merge(c, a)).toBe(true)
    expect(b.merge(a, a)).toBe(false)
    expect(b.remove(d)).toBe(true)
    b.dispose()
    b = open()
    b.events('s', [...all, say('typed before the first run', T - 1)], 's')
    expect(texts(b)).toEqual([['First job to do', 'Second job to do']])
    expect(fs.readFileSync(path.join(dir, 'bulletin.db')).includes('Third job')).toBe(false)
  })

  it('closes, searches and reopens', () => {
    send('Fix the 100% bug')
    const [{ id }] = b.list().issues
    expect(b.close(id)).toBe(true)
    expect(b.list().issues).toEqual([])
    expect(b.search('100%').issues).toMatchObject([{ id, state: 'closed', closed: now }])
    expect(b.search('nothing').issues).toEqual([])
    send('ok') // a closed issue is never joined
    expect(b.reopen(id)).toBe(true)
    expect(states(b)).toEqual(['stopped'])
  })

  it('shows a problem after three failures of one command since the issue began', () => {
    b.events('s', run('a', false), 's') // before the issue
    send('Make the tests pass')
    b.events('s', [...run('b', false), ...run('c', false), ...run('x', false, 'other')], 's')
    b.events('s', run('b', false), 's') // read again
    expect(states(b)).toEqual(['working'])
    b.events('s/agent-a', run('d', false), 's') // a cook's failure counts
    expect(states(b)).toEqual(['problem'])
    b.events('s', run('e', true), 's')
    expect(states(b)).toEqual(['working'])
    b.events('s', ['p', 'q', 'r'].flatMap((id) => run(id, false, 'npm test', 'PowerShell')), 's')
    expect(states(b)).toEqual(['problem'])
  })

  it('stops when the chef and its cooks stop, and notes a session that ended or crashed', () => {
    send('Fix the login bug')
    const chef = agents.get('s')!
    const cook = agent('s/agent-a', { kind: 'subagent', parentId: 's' })
    chef.status = 'idle'
    now += 10_000
    cook.lastActivity = now
    b.tick()
    expect(states(b)).toEqual(['working']) // the cook still works
    cook.status = 'done'
    now += 10_000
    b.tick()
    expect(b.list().issues[0]).toMatchObject({ state: 'stopped', ended: false, agent: 's' })
    send('Add a dark mode')
    chef.status = 'failed'
    b.tick()
    expect(b.list().issues.map((i) => [i.state, i.ended, i.agent])).toEqual([['stopped', true, undefined], ['problem', true, undefined]])
    chef.status = 'running' // started again
    send('try that again please') // a newer message ends the problem
    expect(states(b)).toEqual(['stopped', 'working', 'working'])
  })

  it('brings work back when a silent helper or the chef shows up again', () => {
    send('Build the big thing')
    const cook = agent('s/agent-a', { kind: 'subagent', parentId: 's' })
    agents.get('s')!.status = 'idle'
    now += 11 * 60_000
    b.tick()
    expect(states(b)).toEqual(['stopped'])
    cook.lastActivity = now
    expect(states(b)).toEqual(['working'])
  })

  it('merges into an ended issue without leaving it ended', () => {
    agent('old', { kind: 'launched', status: 'done' })
    send('The first job here', {}, 'old')
    send('The second job here')
    const [a, c] = b.list().issues.map((i) => i.id)
    expect(b.merge(a, c)).toBe(true)
    expect(b.list().issues[0]).toMatchObject({ state: 'working', ended: false, agent: 's' })
  })

  it('believes origin human, and never takes wrappers or slash commands', () => {
    const typed = ['Caveat: do not touch the tests', '/tmp is full, please clean it', 'it shows <agent-message raw, fix that', '[SYSTEM NOTIFICATION] keeps appearing, hide it']
    for (const t of typed) send(t, { origin: 'human' })
    for (const t of ['<bash-input>git log --oneline</bash-input>', '<teammate-message x="1">do the thing</teammate-message>', '<system-reminder>be nice today</system-reminder>', '/model']) send(t, { origin: 'human' })
    send('<bash-stdout>a b c d</bash-stdout>')
    expect(texts(b)).toEqual(typed.map((t) => [t]))
  })

  it('does not count a refused command as a failure', () => {
    send('Push the thing now')
    for (const id of ['a', 'b', 'c'])
      b.events('s', run(id, false).map((e) => (e.kind === 'tool_result' ? { ...e, text: "The user doesn't want to proceed with this tool use." } : e)), 's')
    expect(states(b)).toEqual(['working'])
  })

  it('keeps messages sent during a lock, also one at the start', () => {
    const file = path.join(dir, 'bulletin.db')
    const lock = new DatabaseSync(file)
    lock.exec('BEGIN EXCLUSIVE')
    send('typed during the lock')
    b.tick()
    lock.exec('ROLLBACK')
    b.tick()
    expect(texts(b)).toEqual([['typed during the lock']])
    b.dispose()
    lock.exec('BEGIN EXCLUSIVE')
    b = open()
    send('typed while locked at start')
    lock.exec('ROLLBACK')
    lock.close()
    now += 6000
    b.tick()
    expect(texts(b)).toHaveLength(2)
  }, 30_000) // each locked call waits out the busy_timeout

  it('saves every message of a large read', () => {
    b.events('s', Array.from({ length: 150 }, (_, i) => say('request number ' + i, ++now)), 's')
    expect(texts(b)).toHaveLength(150)
  })

  it('keeps a crash Problem when the transcript is read again after a restart', () => {
    const old = [say('Fix the login bug', ++now), ...run('a', true)]
    b.events('s', old, 's')
    agents.get('s')!.status = 'failed'
    b.tick()
    b.dispose()
    now += 1000
    agent('s', { kind: 'outside' })
    b = open()
    b.events('s', old, 's')
    expect(states(b)).toEqual(['problem'])
  })

  it('shows an idle pane that resumed an old conversation as stopped', () => {
    send('Fix the login bug')
    b.dispose()
    agents = new Map()
    b = createBulletin({ file: path.join(dir, 'bulletin.db'), registry, now: () => now, owns: (id) => id === 'p' })
    b.adopted('s', 'p')
    expect(states(b)).toEqual(['stopped'])
  })

  it('brings back only the newest issue when the chef works on by itself', () => {
    send('Fix the login bug')
    send('Add a dark mode')
    agents.get('s')!.status = 'idle'
    now += 10_000
    b.tick()
    agents.get('s')!.status = 'running'
    b.events('s', run('a', true), 's')
    expect(states(b)).toEqual(['stopped', 'working'])
  })

  it('keeps two requests sent after a rest both Working', () => {
    send('An old job here')
    agents.get('s')!.status = 'idle'
    now += 10_000
    b.tick()
    agents.get('s')!.status = 'running'
    send('The first new request')
    send('The second new request')
    b.events('s', run('a', true), 's')
    expect(states(b)).toEqual(['stopped', 'working', 'working'])
  })

  it('takes a request that begins with a slash word', () => {
    send('/api returns 500, please fix', { origin: 'human' })
    expect(texts(b)).toEqual([['/api returns 500, please fix']])
  })

  it('counts a watched session quiet for 30 minutes as stopped', () => {
    agent('o', { kind: 'outside' })
    send('Fix the login bug', {}, 'o')
    now += 29 * 60_000
    b.tick()
    expect(states(b)).toEqual(['working'])
    now += 2 * 60_000
    b.tick()
    expect(b.list().issues[0]).toMatchObject({ state: 'stopped', ended: false })
    agents.get('o')!.lastActivity = now // it works on: nothing wrong was saved
    expect(states(b)).toEqual(['working'])
  })

  it('after /clear keeps the old conversation apart and ends it', () => {
    send('Fix the login bug')
    b.adopted('n', 's')
    send('yes', {}, 's', 'n')
    send('Add a dark mode', {}, 's', 'n')
    b.tick()
    expect(b.list().issues.map((i) => [i.session, i.ended, i.agent])).toEqual([['s', true, undefined], ['n', false, 's']])
    expect(texts(b)).toEqual([['Fix the login bug'], ['Add a dark mode']])
  })

  it('ends issues of sessions not found after a restart', () => {
    send('Fix the login bug')
    b.dispose()
    agents = new Map()
    b = open()
    b.tick()
    expect(states(b)).toEqual(['working']) // the watcher may not have found it yet
    now += 61_000
    b.tick()
    expect(b.list().issues[0]).toMatchObject({ state: 'stopped', ended: true })
  })

  it('reports unavailable for a damaged or locked file, and never throws', () => {
    const file = path.join(dir, 'bad.db')
    fs.writeFileSync(file, 'this is not a database at all, just some words '.repeat(50))
    const bad = createBulletin({ file, registry })
    bad.events('s', [say('Fix the login bug')], 's')
    bad.tick()
    expect(bad.list()).toEqual({ available: false, issues: [] })
    expect(bad.close(1)).toBe(false)
    bad.dispose()

    const lock = new DatabaseSync(path.join(dir, 'bulletin.db'))
    lock.exec('BEGIN EXCLUSIVE')
    send('Fix the login bug')
    expect(b.list().available).toBe(false)
    lock.exec('ROLLBACK')
    lock.close()
    expect(b.list().available).toBe(true)
  }, 30_000) // each locked call waits out the busy_timeout
})

// The real registry, fed as index.ts feeds it.
describe('Bulletin with the registry', () => {
  let reg: Registry
  let file: (session: string) => string
  beforeEach(() => {
    b.dispose()
    reg = new Registry({ now: () => now })
    b = createBulletin({ file: path.join(dir, 'bulletin.db'), registry: reg, now: () => now, owns: (id) => id === 'L' })
    reg.on('agent-added', (a: Agent) => b.status(a))
    reg.on('agent-updated', (a: Agent) => b.status(a))
    reg.on('events', (id: string, evs: AgentEvent[], session: string) => b.events(id, evs, session))
    reg.markLaunched('L', 'site')
    file = (s) => path.join(dir, s + '.jsonl')
  })
  const rec = (session: string, type: string, content: unknown): void => {
    const line = JSON.stringify({ type, timestamp: new Date((now += 10)).toISOString(), origin: type === 'user' ? { kind: 'human' } : undefined, message: { role: type, content } })
    fs.appendFileSync(file(session), line + '\n')
    fs.utimesSync(file(session), now / 1000, now / 1000)
    reg.upsertFromWatch({ type: 'session', path: file(session), sessionId: session }, parseLine(line))
  }
  const hook = (session: string): void => {
    if (session !== 'L') reg.adopt(session, 'L')
    b.adopted(session, 'L')
  }

  it('does not stay "waiting" after an answered permission prompt, so the next request is kept', () => {
    rec('L', 'user', 'Fix the login bug please')
    reg.setStatus('L', 'needs-you')
    for (const id of ['a', 'b']) {
      rec('L', 'assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } }])
      rec('L', 'user', [{ type: 'tool_result', tool_use_id: id, content: 'ok' }])
    }
    b.close(b.list().issues[0].id)
    reg.setStatus('L', 'idle')
    reg.setStatus('L', 'running')
    rec('L', 'user', 'Now build the settings page')
    expect(texts(b)).toEqual([['Now build the settings page']])
  })

  it('keeps a long answer as a new issue when the chef waits with nothing open', () => {
    rec('L', 'assistant', [{ type: 'text', text: 'hello' }])
    reg.setStatus('L', 'needs-you')
    rec('L', 'user', 'use the second option please')
    expect(texts(b)).toEqual([['use the second option please']])
  })

  it('follows a /resume back to an earlier conversation', () => {
    hook('L')
    rec('L', 'user', 'First request to do here')
    hook('B')
    rec('B', 'user', 'Second conversation request here')
    hook('L')
    rec('L', 'user', 'Third request back in the old one')
    b.tick()
    expect(b.list().issues.map((i) => [i.session, i.state, i.ended, i.agent])).toEqual([
      ['L', 'stopped', false, 'L'],
      ['B', 'stopped', true, undefined],
      ['L', 'working', false, 'L']
    ])
  })
})

describe('Bulletin, a chef watched from outside', () => {
  let reg: Registry
  let clock: number
  const feed = (session: string, o: object, agentId?: string, meta?: object): void => {
    const line = JSON.stringify({ timestamp: new Date((clock += 1000)).toISOString(), ...o })
    const p = path.join(dir, agentId ? agentId + '.jsonl' : session + '.jsonl')
    fs.appendFileSync(p, line + '\n')
    fs.utimesSync(p, clock / 1000, clock / 1000)
    reg.upsertFromWatch({ type: agentId ? 'subagent' : 'session', path: p, sessionId: session, ...(agentId ? { agentId } : {}) }, parseLine(line), meta)
  }
  const user = (content: string): object => ({ type: 'user', origin: { kind: 'human' }, message: { content } })
  const said = { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } }
  const end = { type: 'system', subtype: 'turn_duration' }
  const settle = (): void => {
    now = clock + 6000
    b.tick()
  }
  beforeEach(() => {
    b.dispose()
    clock = now
    reg = new Registry({ now: () => now })
    b = createBulletin({ file: path.join(dir, 'bulletin.db'), registry: reg, now: () => now })
    reg.on('agent-added', (a: Agent) => b.status(a))
    reg.on('agent-updated', (a: Agent) => b.status(a))
    reg.on('events', (id: string, evs: AgentEvent[], session: string) => b.events(id, evs, session))
  })

  it('moves a request to To check when the turn ends, and keeps the next one in Working', () => {
    feed('o', user('Fix the login bug'))
    feed('o', said)
    settle()
    expect(states(b)).toEqual(['working'])
    feed('o', end)
    settle()
    expect(states(b)).toEqual(['stopped'])
    feed('o', user('Now add a dark mode'))
    settle()
    expect(states(b)).toEqual(['stopped', 'working'])
  })

  it('keeps Working while a helper of that chef works', () => {
    feed('o', user('Fix the login bug'))
    feed('o', said, 'agent-a', { finished: false })
    feed('o', end)
    settle()
    expect(states(b)).toEqual(['working'])
    // silent is not finished: a watched chef's helper gets the watched half hour
    now = clock + 15 * 60_000
    b.tick()
    expect(states(b)).toEqual(['working'])
    now = clock + 31 * 60_000
    b.tick()
    expect(states(b)).toEqual(['stopped'])
  })
})
