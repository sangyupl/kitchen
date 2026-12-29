import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Registry } from '../../src/main/agents/registry'
import { openNames } from '../../src/main/names'
import { parseLine } from '../../src/main/transcript/parse'
import { fitName } from '../../src/shared/user-text'
import type { AgentEvent } from '../../src/shared/types'

let dir: string
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'))))
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const sess = (id: string) => {
  const p = path.join(dir, `${id}.jsonl`)
  fs.writeFileSync(p, '{}')
  return { type: 'session' as const, path: p, sessionId: id }
}
const ask = (text: string): AgentEvent => ({ kind: 'text', role: 'user', text, ts: 1 })
const line = (type: string, key: string, name: string): AgentEvent[] => parseLine(JSON.stringify({ type, [key]: name, sessionId: 'x' }))
const ai = (n: string): AgentEvent[] => line('ai-title', 'aiTitle', n)
const rename = (n: string): AgentEvent[] => line('custom-title', 'customTitle', n)

describe('session names', () => {
  it('typed wins over /rename, which wins over the name Claude gave, which wins over the first request', () => {
    const r = new Registry()
    r.markLaunched('L', 't')
    r.upsertFromWatch(sess('L'), [ask('Fix the\nlogin page')])
    const title = (): string => r.get('L')!.title
    expect(title()).toBe('Fix the login page')
    r.upsertFromWatch(sess('L'), ai('Login repair'))
    r.upsertFromWatch(sess('L'), ai('Login rework'))
    expect(title()).toBe('Login rework')
    r.upsertFromWatch(sess('L'), rename('Door'))
    r.upsertFromWatch(sess('L'), ai('Later guess'))
    expect(title()).toBe('Door')
    expect(r.rename('L', 'L', 'Mine')).toBe(true)
    r.upsertFromWatch(sess('L'), rename('Window'))
    expect(title()).toBe('Mine')
    expect(r.rename('L', 'L', '  ')).toBe(true) // empty: back to Claude's
    expect(title()).toBe('Window')
  })

  it('names go by conversation: /clear starts anew, /resume brings the old one back', () => {
    const r = new Registry()
    r.markLaunched('L', 't')
    r.upsertFromWatch(sess('L'), [ask('old')])
    r.rename('L', 'L', 'Mine')
    r.adopt('N', 'L')
    expect(r.get('L')).toMatchObject({ title: 'new agent', conversation: 'N' })
    expect(r.rename('L', 'L', 'Too late')).toBe(false) // typed for the conversation before
    r.upsertFromWatch(sess('L'), ai('About the old one')) // a late line of the old file
    r.upsertFromWatch(sess('N'), [ask('New work'), ...ai('Second job')])
    expect(r.get('L')!.title).toBe('Second job')
    r.adopt('L', 'L')
    expect(r.get('L')).toMatchObject({ title: 'Mine', conversation: 'L' })
  })

  it('a helper keeps its own title and cannot be renamed; title lines are not passed on', () => {
    const r = new Registry()
    const seen: string[] = []
    r.on('events', (_id, evs: AgentEvent[]) => seen.push(...evs.map((e) => e.kind)))
    r.upsertFromWatch(sess('s'), [ask('go'), ...ai('Named')])
    const p = path.join(dir, 'agent-a.jsonl')
    fs.writeFileSync(p, '{}')
    r.upsertFromWatch({ type: 'subagent-meta', path: p, sessionId: 's', agentId: 'agent-a' }, [], { description: 'Reviewer' })
    expect(r.rename('s/agent-a', 's', 'Other')).toBe(false)
    expect(r.get('s/agent-a')!.title).toBe('Reviewer')
    expect(seen).toEqual(['text'])
  })

  it('odd characters: one line, no control or direction marks, 60 whole characters, emoji kept', () => {
    const r = new Registry()
    r.upsertFromWatch(sess('s'), [ask('go')])
    r.rename('s', 's', 'a\u0000b\r\nc\u202e <b>x</b> 👩‍🍳')
    expect(r.get('s')!.title).toBe('a b c <b>x</b> 👩‍🍳')
    r.upsertFromWatch(sess('s'), rename('z'))
    r.rename('s', 's', '🍳'.repeat(80))
    expect(r.get('s')!.title).toBe('🍳'.repeat(59) + '…')
    r.rename('s', 's', '\u200b\u061c\u200d \u2800')
    expect(r.get('s')!.title).toBe('z') // nothing to see counts as empty
  })

  it('a session that starts with a slash command is a new agent, never its id', () => {
    const r = new Registry()
    r.upsertFromWatch(sess('s'), [ask('<command-name>/loop</command-name>'), { kind: 'tool_use', id: 'u', name: 'Read', input: {}, ts: 1 }])
    expect(r.get('s')!.title).toBe('new agent')
  })

  it('a pane can be named before its first request, and the name stays', () => {
    const r = new Registry()
    const added: string[] = []
    r.on('agent-added', (a) => added.push(a.title))
    r.markLaunched('L', 't')
    expect(r.rename('L', 'L', 'Early')).toBe(true)
    const e = sess('L')
    r.upsertFromWatch(e, [ask('go')])
    expect(r.get('L')).toMatchObject({ title: 'Early', filePath: e.path, kind: 'launched', tab: 't' })
    expect(added).toHaveLength(1)
    expect(r.rename('other', 'other', 'x')).toBe(false)
  })

  it('a full box loses what was just typed, not the last letter, and the cursor stays', () => {
    const full = 'a'.repeat(60)
    expect(fitName('aaXY' + full.slice(2), 4)).toEqual([full, 2])
    expect(fitName('short', 2)).toEqual(['short', 2])
  })

  it('a names file that cannot be read is never written over, and an earlier .bad copy stays', () => {
    const file = path.join(dir, 'names.json')
    fs.writeFileSync(file, 'broken one')
    openNames(file)
    fs.writeFileSync(file, 'broken two')
    openNames(file)
    const copies = fs.readdirSync(dir).filter((f) => f.endsWith('.bad')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    expect(copies.sort()).toEqual(['broken one', 'broken two'])
    const locked = path.join(dir, 'locked.json')
    fs.mkdirSync(locked) // reading it fails, as a locked file does
    const held = openNames(locked)
    expect(() => held.set('c', 'New')).toThrow()
    fs.rmdirSync(locked)
    fs.writeFileSync(locked, '{"old":"Kept"}')
    held.set('c', 'New')
    expect(JSON.parse(fs.readFileSync(locked, 'utf8'))).toEqual({ old: 'Kept', c: 'New' })
  })

  it('typed names survive a restart; a broken file is set aside and does not stop anything', () => {
    const file = path.join(dir, 'names.json')
    openNames(file).set('c1', 'Kept')
    expect(openNames(file).get('c1')).toBe('Kept')
    openNames(file).set('c1', '')
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({})
    fs.writeFileSync(file, '{"c1": "Ke')
    const broken = openNames(file)
    expect(broken.get('c1')).toBeUndefined()
    broken.set('c2', 'New')
    expect(openNames(file).get('c2')).toBe('New')
    expect(fs.readFileSync(file + '.bad', 'utf8')).toBe('{"c1": "Ke')
  })
})
