import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createBulletin } from '../../src/main/bulletin/track'
import { createRequests } from '../../src/main/bulletin/requests'
import type { Message } from '../../src/main/todos/delivery'
import type { Agent } from '../../src/shared/types'

let dir: string
let now: number
let agents: Map<string, Agent>
let queue: Message[]
let started: { cwd: string; tab: string; prompt: string }[]
let b: ReturnType<typeof createBulletin>
let r: ReturnType<typeof createRequests>
let held: boolean
const registry = { get: (id: string) => agents.get(id), all: () => [...agents.values()] }
const open = (): void => {
  b = createBulletin({ file: path.join(dir, 'b.db'), registry, now: () => now })
  r = createRequests({
    bulletin: b, registry, home: 'C:\\Users\\me', now: () => now,
    chef: { send: (_k, m) => void queue.push(m), draft: () => false, isHeld: () => held },
    launch: (o) => (started.push(o), 'n')
  })
}
const restart = (): void => (b.dispose(), agents.clear(), (now += 1000), open())
const agent = (id: string): Agent => {
  const a: Agent = { id, kind: 'launched', steerable: true, title: id, tab: 'site', cwd: dir, status: 'idle', filePath: '', lastActivity: now }
  agents.set(id, a)
  return a
}
/** The chef's log shows this message of the owner. */
const read = (text: string, id = 's'): void => b.events(id, [{ kind: 'text', role: 'user', origin: 'human', text, ts: ++now }], id)
const list = () => r.list(b.list())
const notes = () => list().issues.map((i) => i.messages.map((m) => m.text))
const waiting = () => list().requests!.map((x) => [x.text, x.state])
/** What the terminal does with the queue: typed when it still stands. */
const type = (): string[] =>
  queue.splice(0).flatMap((m) => {
    const ok = m.stands!()
    m.done(ok)
    return ok ? [m.text] : []
  })

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'req-'))
  now = 1_000_000
  agents = new Map()
  queue = []
  started = []
  held = false
  open()
  agent('s')
  read('Fix the login page')
})
afterEach(() => (b.dispose(), fs.rmSync(dir, { recursive: true, force: true })))

describe('New request', () => {
  it('is one note: it waits until the chef has read it, then it is a note of its own, however short', () => {
    expect(r.save({ text: 'Dark\nmode', folder: dir, how: 'send', agent: 's' })).toEqual({ why: '' })
    expect(waiting()).toEqual([['Dark\nmode', 'queued']])
    expect(notes()).toHaveLength(1)
    expect(type()).toEqual(['Dark\nmode'])
    expect(waiting()).toEqual([['Dark\nmode', 'typed']])
    read('Dark mode') // a terminal takes a line break as a space
    expect(waiting()).toEqual([])
    expect(notes()).toEqual([['Fix the login page'], ['Dark mode']])
  })

  it('starts a new chef with it as its first prompt, which is one note too', () => {
    expect(r.save({ text: 'Add a menu', folder: dir, how: 'new' })).toEqual({ why: '', launched: 'n' })
    expect(started).toEqual([{ cwd: dir, tab: 'site', prompt: 'Add a menu' }])
    agent('n')
    read('Add a menu', 'n')
    expect([waiting(), notes()]).toEqual([[], [['Fix the login page'], ['Add a menu']]])
  })

  it('is not doubled when it is edited again after its chef may have got it', () => {
    r.save({ text: 'Add a menu', folder: dir, how: 'new' })
    r.back(list().requests![0].id)
    expect(list().requests![0]).toMatchObject({ state: 'kept', why: expect.stringContaining('may already have this') })
    agent('n')
    read('Add a menu', 'n')
    expect(waiting()).toEqual([])
  })

  it('nor when it was copied, edited again and then pasted', () => {
    r.save({ text: 'Add a menu', folder: dir, how: 'copied', agent: 's' })
    r.back(list().requests![0].id)
    expect(list().requests![0]).toMatchObject({ state: 'kept', why: expect.stringContaining('may already have this') })
    read('Add a menu')
    expect(waiting()).toEqual([])
  })

  it('names the chefs that take nothing yet, and keeps the folder of a kept one', () => {
    expect(list().waiting).toEqual({})
    held = true
    expect(list().waiting).toEqual({ s: 'held' })
    r.save({ text: 'Later', folder: dir, how: 'keep' })
    for (let i = 0; i < 31; i++) b.store()!.setPlace('D:\\' + i, 'x', ++now)
    expect(list().places!.map((p) => p.folder)).toContain(dir)
  })

  it('taken back is not typed, and a second send is typed once', () => {
    r.save({ text: 'Dark mode', folder: dir, how: 'send', agent: 's' })
    const id = list().requests![0].id
    r.back(id)
    expect(r.save({ id, text: 'Dark mode please', folder: dir, how: 'send', agent: 's' }).why).toBe('')
    expect(type()).toEqual(['Dark mode please'])
    expect(waiting()).toEqual([['Dark mode please', 'typed']])
  })

  it('kept ones survive a restart; one that was not sent before it is kept too, and is not sent by itself', () => {
    r.save({ text: 'Later', folder: dir, how: 'keep' })
    r.save({ text: 'Soon', folder: dir, how: 'send', agent: 's' })
    queue = []
    restart()
    expect(waiting()).toEqual([['Later', 'kept'], ['Soon', 'kept']])
    expect(list().requests![1].why).toContain('before this was sent')
    expect(queue).toEqual([])
  })

  it('goes only to a folder Kitchen knows, and never as a command', () => {
    expect(() => r.save({ text: 'x', folder: 'C:\\Windows', how: 'new' })).toThrow()
    expect(r.save({ text: '!rm -r .', folder: dir, how: 'send', agent: 's' }).why).toContain('Start with a word')
    expect([started, queue, waiting()]).toEqual([[], [], []])
  })
})
