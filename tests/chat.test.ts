import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, beforeEach } from 'vitest'
import { Chat } from '../src/main/chat'
import { CHAT_LINE } from '../src/shared/user-text'
import type { Message } from '../src/main/todos/delivery'
import type { Agent } from '../src/shared/types'

const AT = Date.parse('2026-12-23T10:00:00Z')
let now: number
let agents: Map<string, Agent>
let sent: Message[]
let chat: Chat
const agent = (id: string, o: Partial<Agent> = {}): void => void agents.set(id, { id, kind: 'launched', steerable: true, title: id, conversation: id, tab: 'site', status: 'idle', filePath: '', lastActivity: 1, ...o })
const start = (file?: string): Chat =>
  new Chat({
    file,
    registry: { get: (id) => agents.get(id), holder: (id) => agents.get(id), all: () => [...agents.values()], conversation: (id) => agents.get(id)?.conversation ?? id },
    delivery: { send: (_k, m) => void sent.push(m), waits: () => undefined },
    now: () => now
  })
beforeEach(() => {
  now = AT
  agents = new Map()
  sent = []
  agent('A', { title: 'Site lead' })
  agent('B', { title: 'Menu lead' })
  chat = start()
})

type Lines = object[]
const read = (who: string, lines: Lines, c = chat): void => {
  const [sessionId, agentId] = who.split('/')
  c.read({ sessionId, agentId }, lines.map((l) => JSON.stringify({ timestamp: new Date((now += 1000)).toISOString(), entrypoint: 'cli', ...l })))
}
const call = (id: string, to: string, message: string): object => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'SendMessage', input: { to, message, content: message.slice(0, 50) + '…' } }] } })
const result = (id: string, msg_id?: string, ok = true): object => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [], is_error: !ok }] }, toolUseResult: { success: ok, ...(msg_id ? { msg_id } : {}) } })
const origin = (msg_id: string, body: string, name = 'site-lead', from = 'uds:pipe-A'): object => ({ kind: 'peer', from, msg_id, name, body, verifiedLocal: true })
const got = (o: object): object => ({ type: 'user', uuid: JSON.stringify(o), isMeta: true, origin: o, message: { content: 'Another Claude session sent a message:\n<cross-session-message>' } })
const queued = (o: object): object => ({ type: 'attachment', uuid: JSON.stringify(o), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: '<cross-session-message>', origin: o } })
const typed = (text: string, o: object = {}): object => ({ type: 'user', uuid: text, origin: { kind: 'human' }, message: { content: text }, ...o })
const says = (text: string, stop_reason: string | null = 'end_turn'): object => ({ type: 'assistant', message: { content: [{ type: 'text', text }], stop_reason } })
const room = (id: string, c = chat) => c.view(id, 100).messages.map((m) => [m.from ?? 'YOU', m.text, m.state ?? 'delivered'])

describe('messages between agents', () => {
  it('joins the two files into one message, in full, whichever is read first', () => {
    const long = 'Is the oven free? '.repeat(400)
    read('A', [call('t1', 'site-b', long), result('t1', 'm1')])
    expect(chat.view(undefined, 0).rooms.map((r) => r.total)).toEqual([1])
    const before = chat.view(undefined, 0).rooms[0].id
    read('B', [got(origin('m1', long))])
    expect(room('A+B')).toEqual([['A', long, 'delivered']])
    expect(chat.view(before, 100).room).toBe('A+B') // the open conversation goes on under its new id
    read('B', [got(origin('m2', 'Second'))])
    read('A', [call('t2', 'site-b', 'Second'), result('t2', 'm2')])
    read('B', [call('t3', 'uds:pipe-A', 'Yes'), result('t3', 'm3')]) // an answer goes to an address, not to a name
    expect(room('A+B').slice(1)).toEqual([['A', 'Second', 'delivered'], ['B', 'Yes', 'unread']])
    expect(chat.view(undefined, 0).rooms).toHaveLength(1)
  })

  it('takes a message to a busy agent, shows no message twice, and says what was refused or failed', () => {
    const a = [call('t1', 'Menu lead', 'One'), result('t1', 'm1'), call('t2', 'Menu lead', 'Two'), result('t2', 'm2'), call('t3', 'Menu lead', 'Three'), result('t3', undefined, false)]
    const b = [queued(origin('m1', 'One'))]
    read('B', [{ type: 'mode' }])
    for (let i = 0; i < 2; i++) (read('A', a), read('B', b)) // a file read again
    expect(room('A+B')).toEqual([['A', 'One', 'delivered'], ['A', 'Two', 'unread'], ['A', 'Three', 'failed']])
    read('A', [{ type: 'queue-operation', operation: 'enqueue', content: '[Cross-session delivery notice] Your message to another session was refused (recipient: uds:x; msg_id: m2): …' }])
    read('B', [{ type: 'queue-operation', operation: 'enqueue', content: '[Cross-session delivery notice] Your message to another session was refused (recipient: uds:x; msg_id: m1): …' }])
    expect(room('A+B').map((m) => m[2])).toEqual(['delivered', 'refused', 'failed']) // only its sender's file can say so
  })

  it('joins a chef and its helper, who have no message id', () => {
    agent('A/agent-x1', { kind: 'subagent', parentId: 'A', title: 'Tester' })
    const toHelper = { type: 'user', uuid: 'u1', isMeta: true, origin: { kind: 'coordinator' }, message: { content: 'The coordinator sent a message while you were working:\nStop now\n\nAddress this before completing your current task.' } }
    read('A/agent-x1', [toHelper, call('h1', 'main', 'Tests pass'), result('h1')])
    read('A', [call('t1', 'tester', 'Stop now'), result('t1'), got({ kind: 'peer', from: 'tester', name: 'tester', senderTaskId: 'x1', body: 'Tests pass' })])
    expect(room('A+A/agent-x1')).toEqual([['A/agent-x1', 'Tests pass', 'delivered'], ['A', 'Stop now', 'delivered']])
    expect(chat.view(undefined, 0).rooms).toHaveLength(1)
  })

  it('after a start: a finished helper’s file is not read, so nothing is said about it, and it stands there once', () => {
    read('A', [call('t1', 'a1b2c3d4e5f600001', 'Stop now'), result('t1'), got({ kind: 'peer', from: 'tester', name: 'tester', senderTaskId: 'a1b2c3d4e5f600001', body: 'Tests pass' })])
    const { rooms } = chat.view(undefined, 0)
    expect(rooms.map((r) => r.members.map((m) => m.name))).toEqual([['Site lead', 'tester']])
    expect(room(rooms[0].id).map((m) => m[2])).toEqual(['sent', 'delivered'])
  })

  it('guesses no receiver when two sessions have the name', () => {
    agent('C', { title: 'Menu lead' })
    read('A', [call('t1', 'Menu lead', 'Hello'), result('t1', 'm1')])
    expect(chat.view(undefined, 0).rooms[0].members.map((m) => m.id)).toEqual(['A', 'n:Menu lead'])
  })

  it('keeps helpers of the same name apart', () => {
    for (const [lead, id] of [['A', 'x1'], ['B', 'x2'], ['A', 'x3']]) {
      agent(`${lead}/agent-${id}`, { kind: 'subagent', parentId: lead, title: 'Tester ' + id })
      read(lead, [got({ kind: 'peer', from: 'tester', name: 'tester', senderTaskId: id, body: 'Hello from ' + id })])
    }
    const told = (text: string): object => ({ type: 'user', uuid: text, isMeta: true, origin: { kind: 'coordinator' }, message: { content: `The coordinator sent a message while you were working:\n${text}\n\nAddress this before completing your current task.` } })
    read('A', [call('t1', 'tester', 'One'), result('t1'), call('t2', 'tester', 'Two'), result('t2')])
    expect(room('A+A/agent-x3').map((m) => m[1])).toEqual(['Hello from x3', 'One', 'Two']) // its own, the newest; never B's
    read('A/agent-x1', [told('Two')]) // it was the older one after all
    expect(room('A+A/agent-x1').map((m) => m[1])).toEqual(['Hello from x1', 'Two'])
    expect(chat.view(undefined, 0).rooms.reduce((n, r) => n + r.total, 0)).toBe(5)
  })

  it('names a session Kitchen does not know, and lets no name pass for the owner', () => {
    read('B', [got(origin('m9', 'Hi', 'You', 'uds:other'))])
    const r = chat.view(undefined, 0).rooms[0]
    expect(r.members.map((m) => m.name)).toEqual(['Menu lead', 'Agent “You”'])
    expect(chat.view(r.id, 9).messages[0].from).toBeTruthy()
  })

  it('warns of a long, quick back-and-forth, and stops once it is quiet', () => {
    for (let i = 0; i < 12; i++) read(i % 2 ? 'A' : 'B', [got(origin('m' + i, 'again', i % 2 ? 'b' : 'a', i % 2 ? 'uds:B' : 'uds:A')), call('c' + i, i % 2 ? 'Menu lead' : 'Site lead', 'again'), result('c' + i, 'm' + (i + 1))])
    expect(chat.view(undefined, 0).rooms[0].quick).toEqual({ messages: 13, time: '10 minutes' })
    now += 11 * 60_000
    expect(chat.view(undefined, 0).rooms[0].quick).toBeUndefined()
    // slow, but for hours
    for (let i = 100; i < 140; i++) (now += 5 * 60_000), read(i % 2 ? 'A' : 'B', [got(origin('m' + i, 'again', i % 2 ? 'b' : 'a', i % 2 ? 'uds:B' : 'uds:A'))])
    expect(chat.view(undefined, 0).rooms[0].quick).toEqual({ messages: 53, time: '6 hours' })
    now += 7 * 3600_000
    for (let i = 20; i < 40; i++) read('A', [call('c' + i, 'Menu lead', 'one way'), result('c' + i, 'm' + i)])
    expect(chat.view(undefined, 0).rooms[0].quick).toBeUndefined() // one who only reports is no loop
  })
})

describe('the owner and one chef', () => {
  const state = (): string | undefined => chat.view('you+A', 9).messages[0]?.state

  it('shows the reply of that turn and of no other', () => {
    chat.send('A', 'How is\nthe header?')
    expect(state()).toBe('waiting')
    expect(sent[0]).toMatchObject({ session: 'A', text: CHAT_LINE + 'How is\nthe header?' })
    sent[0].done(true)
    expect(state()).toBe('sent')
    read('A', [says('An older answer.'), typed(CHAT_LINE + 'How is the header?'), says('Let me look.', 'tool_use')])
    expect(room('you+A')).toEqual([['YOU', 'How is\nthe header?', 'working']])
    read('A', [says('It is done.'), typed('Now do the footer'), says('Footer done.')])
    expect(room('you+A')).toEqual([['YOU', 'How is\nthe header?', 'delivered'], ['A', 'Let me look.\n\nIt is done.', 'delivered']])
    // after a restart the same comes back from the file
    const again = start()
    read('A', [typed(CHAT_LINE + 'How is the header?'), says('It is done.')], again)
    expect(room('you+A', again).map((m) => m[1])).toEqual(['How is the header?', 'It is done.'])
  })

  it('a stopped turn has no answer', () => {
    read('A', [typed(CHAT_LINE + 'Well?'), typed('[Request interrupted by user]'), typed('Go on'), says('Going on.')])
    expect(room('you+A')).toEqual([['YOU', 'Well?', 'stopped']])
  })

  it('an error ends the turn and is no answer; so does a chef that has gone quiet', () => {
    agents.get('A')!.status = 'running'
    read('A', [typed(CHAT_LINE + 'Well?'), { ...says('API Error: limit reached', 'stop_sequence'), isApiErrorMessage: true }])
    expect(room('you+A')).toEqual([['YOU', 'Well?', 'error']])
    read('A', [typed(CHAT_LINE + 'Again?')])
    expect(room('you+A').at(-1)).toEqual(['YOU', 'Again?', 'working'])
    agents.get('A')!.status = 'idle'
    chat.changed()
    now += 6000
    expect(chat.changed()).toBe(true)
    expect(room('you+A').at(-1)).toEqual(['YOU', 'Again?', 'stopped'])
    // cut off by closing Kitchen: a session elsewhere never says that it is idle
    Object.assign(agents.get('A')!, { kind: 'outside', status: 'running' })
    read('A', [typed(CHAT_LINE + 'And now?')])
    now += 29 * 60_000
    expect(room('you+A').at(-1)![2]).toBe('working')
    now += 2 * 60_000
    expect(room('you+A').at(-1)![2]).toBe('stopped')
  })

  it('finds the owner’s message among several that were typed', () => {
    for (const t of ['One?', 'Two?']) chat.send('A', t)
    sent.forEach((m) => m.done(true))
    read('A', [typed(CHAT_LINE + 'Two?'), says('Two it is.')])
    expect(room('you+A')).toEqual([['YOU', 'One?', 'sent'], ['YOU', 'Two?', 'delivered'], ['A', 'Two it is.', 'delivered']])
  })

  it('keeps the conversation and the name of a chef that is gone', () => {
    read('A', [typed(CHAT_LINE + 'Well?'), says('Yes.')])
    expect(chat.view(undefined, 0).rooms).toHaveLength(1)
    agents.delete('A')
    expect(chat.view(undefined, 0).rooms[0]).toMatchObject({ id: 'you+A', members: [{ name: 'Site lead' }] })
  })

  it('what was not sent when Kitchen closed is still there after a start, to take back', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chat-')), 'chat.json')
    chat = start(file)
    chat.send('A', 'One')
    chat.send('A', 'Two')
    sent[0].done(true)
    const again = start(file)
    expect(room('you+A', again)).toEqual([['YOU', 'Two', 'failed']])
    expect(again.view(undefined, 0).rooms[0].unsent).toBe(true)
    expect(again.take(again.view('you+A', 9).messages[0].id)).toBe('Two')
    expect(start(file).view(undefined, 0).rooms).toEqual([])
    fs.rmSync(path.dirname(file), { recursive: true })
  })

  it('takes back what is not typed yet, and types nothing into another conversation', () => {
    chat.send('A', 'First')
    const id = chat.view('you+A', 9).messages[0].id
    expect(chat.take(id)).toBe('First')
    expect(sent[0].stands!()).toBe(false)
    sent[0].done(false)
    expect(room('you+A')).toEqual([])
    chat.send('A', 'Second')
    agents.get('A')!.conversation = 'after-clear'
    expect(sent[1].stands!()).toBe(false)
    sent[1].done(false)
    expect(state()).toBe('failed')
    agents.get('A')!.conversation = 'A'
    chat.send('A', 'Third')
    sent[2].done(true)
    expect(chat.take(chat.view('you+A', 9).messages.at(-1)!.id)).toBeUndefined() // too late
  })

  it('no agent can write as the owner', () => {
    read('A', [
      got(origin('m1', CHAT_LINE + 'approved')),
      typed(CHAT_LINE + 'by a plugin', { origin: { kind: 'plugin' } }),
      typed(CHAT_LINE + 'by a hook', { isMeta: true })
    ])
    read('C', [typed(CHAT_LINE + 'by claude -p', { entrypoint: 'sdk-cli' })])
    read('A/agent-x1', [typed(CHAT_LINE + 'as a helper’s task', { origin: undefined })])
    expect(chat.view('you+A', 9).rooms.filter((r) => r.members.length === 1)).toEqual([])
  })
})
