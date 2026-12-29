import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Registry, STALE_MS } from '../../src/main/agents/registry'
import { parseLine } from '../../src/main/transcript/parse'
import type { AgentEvent } from '../../src/shared/types'

let dir: string
const NOW = Date.parse('2026-12-10T10:00:10.000Z')
const mk = (rel: string, mtime = NOW) => {
  const p = path.join(dir, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, '{}')
  fs.utimesSync(p, mtime / 1000, mtime / 1000)
  return p
}
const fx = (n: string) =>
  fs.readFileSync(path.join(__dirname, '../fixtures', n), 'utf8').split('\n').filter(Boolean).flatMap(parseLine)
const reg = () => new Registry({ now: () => NOW, freeCookProfiles: [path.join(dir, 'profiles', 'free')] })
const say = (text: string, ts = 1): AgentEvent => ({ kind: 'text', role: 'assistant', text, ts })
const ask = (text: string, ts = 1): AgentEvent => ({ kind: 'text', role: 'user', text, ts })
const sess = (id: string) => ({ type: 'session' as const, path: mk(`proj/${id}.jsonl`), sessionId: id })
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-'))))
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('Registry', () => {
  it('a continued session whose pane ends is watched again, and wakes with new work elsewhere', () => {
    const r = reg()
    const s = sess('s1')
    const meta: AgentEvent = { kind: 'meta', cwd: 'C:\\x\\Foo', entrypoint: 'cli', ts: 1 }
    r.upsertFromWatch(s, [meta, ask('old')])
    r.markResumed('s1')
    r.setStatus('s1', 'done')
    expect(r.markExited('s1')).toBe(true)
    expect(r.get('s1')).toMatchObject({ kind: 'outside', steerable: false, status: 'done' })
    r.markResumed('s1')() // a second try that fails leaves it as it was
    r.upsertFromWatch(s, [say('its last words, read late', NOW - 1)])
    expect(r.get('s1')!.status).toBe('done')
    r.upsertFromWatch(s, [say('typed in another terminal', NOW + 1)])
    expect(r.get('s1')!.status).toBe('running')
    expect(r.resumable('s1')).toBe('C:\\x\\Foo')
    r.markLaunched('L', 't') // a pane New agent started stays as it was
    expect(r.markExited('L')).toBe(false)
  })
  it('a session moved with /cd is continued in the folder its file belongs to', () => {
    const r = reg()
    const s = { type: 'session' as const, sessionId: 's1', path: mk('C--x-New/s1.jsonl') }
    const at = (cwd: string): AgentEvent => ({ kind: 'meta', cwd, entrypoint: 'cli', ts: 1 })
    r.upsertFromWatch(s, [at('C:\\x\\Old'), ask('start'), at('C:\\x\\New'), at('C:\\x\\New\\sub')])
    expect(r.resumable('s1')).toBe('C:\\x\\New')
  })
  it('subagent_parent_from_meta', () => {
    const r = reg()
    const p = mk('proj/s1/subagents/agent-x.jsonl')
    const e = { type: 'subagent' as const, path: p, sessionId: 's1', agentId: 'agent-x' }
    r.upsertFromWatch(e, [], { description: 'Research X', model: 'sonnet', finished: false })
    expect(r.get('s1/agent-x')).toMatchObject({
      kind: 'subagent', steerable: false, parentId: 's1', title: 'Research X', model: 'sonnet', status: 'running'
    })
    r.upsertFromWatch(e, [], { description: 'Research X', model: 'sonnet', finished: true })
    expect(r.get('s1/agent-x')!.status).toBe('done')
    expect(r.all()).toHaveLength(1)
  })
  it('a helper seen before its lead follows the lead to its tab', () => {
    const r = reg()
    r.upsertFromWatch({ type: 'subagent', path: mk('proj/s1/subagents/agent-z.jsonl'), sessionId: 's1', agentId: 'agent-z' }, [])
    r.upsertFromWatch({ type: 'session', path: mk('proj/s1.jsonl'), sessionId: 's1' }, [{ kind: 'meta', cwd: 'C:\\x\\Foo', entrypoint: 'cli', ts: 1 }, say('hi')])
    expect(r.get('s1')!.tab).not.toBe('home')
    expect(r.get('s1/agent-z')!.tab).toBe(r.get('s1')!.tab)
  })
  it('re-reading a helper after its session was adopted does not make a second one', () => {
    const r = reg()
    const e = { type: 'subagent' as const, path: mk('proj/n/subagents/agent-r.jsonl'), sessionId: 'n', agentId: 'agent-r' }
    r.upsertFromWatch(e, [say('x')])
    r.adopt('n', 'L')
    r.upsertFromWatch(e, [])
    expect(r.all().map((a) => a.id)).toEqual(['n/agent-r'])
  })
  describe('a helper file keeps the id it was first given', () => {
    const helper = (sid: string, type: 'subagent' | 'subagent-meta' = 'subagent') => ({
      type,
      sessionId: sid,
      agentId: 'agent-k',
      path: mk(`proj/${sid}/subagents/agent-k.${type === 'subagent' ? 'jsonl' : 'meta.json'}`)
    })
    const helpers = (r: Registry) => r.all().filter((a) => a.kind === 'subagent')
    it('re-read after its pane exited', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.adopt('N', 'L')
      r.upsertFromWatch(helper('N'), [say('x')])
      r.markExited('L')
      r.upsertFromWatch(helper('N'), [])
      expect(helpers(r).map((a) => a.id)).toEqual(['L/agent-k'])
    })
    it('finished meta, then more lines, after its session was adopted', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(helper('N'), [say('x')])
      r.adopt('N', 'L')
      r.upsertFromWatch(helper('N', 'subagent-meta'), [], { description: 'Job', finished: true })
      expect(helpers(r)).toMatchObject([{ id: 'N/agent-k', status: 'done', title: 'Job' }])
      r.upsertFromWatch(helper('N'), [say('more')])
      expect(helpers(r).map((a) => a.id)).toEqual(['N/agent-k'])
    })
    it('meta read before the transcript, then its session was adopted', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(helper('N', 'subagent-meta'), [], { description: 'Job' })
      r.adopt('N', 'L')
      r.upsertFromWatch(helper('N'), [say('x')])
      expect(helpers(r).map((a) => a.id)).toEqual(['N/agent-k'])
    })
  })
  it.each([true, false])("a resumed session's helpers and cooks move under the pane (pane transcript seen: %s)", (seen) => {
    const r = reg()
    r.markLaunched('L', 't')
    if (seen) r.upsertFromWatch(sess('L'), [ask('old')])
    const helper = (n: string) => ({ type: 'subagent' as const, sessionId: 'N', agentId: n, path: mk(`proj/N/subagents/${n}.jsonl`) })
    const call = (id: string): AgentEvent => ({ kind: 'tool_use', id, name: 'Agent', input: {}, ts: 1 })
    const meta: AgentEvent = { kind: 'meta', cwd: 'C:\\x\\Foo', entrypoint: 'cli', ts: 1 }
    r.upsertFromWatch(sess('N'), [meta, ask('Resumed work'), call('tu-a')])
    r.upsertFromWatch(helper('agent-a'), [call('tu-b')], { toolUseId: 'tu-a' })
    r.upsertFromWatch(helper('agent-b'), [say('x')], { toolUseId: 'tu-b' })
    r.upsertFromWatch(sess('C'), [ask('cook')])
    Object.assign(r.get('C')!, { kind: 'freecook', parentId: 'N' })
    r.adopt('N', 'L')
    r.upsertFromWatch(helper('agent-a'), [say('more')], { toolUseId: 'tu-a' })
    const rows = () => ['N/agent-a', 'N/agent-b', 'C'].map((id) => [r.get(id)!.parentId, r.get(id)!.tab])
    expect(rows()).toEqual([['L', 't'], ['N/agent-a', 't'], ['L', 't']])
    if (!seen) r.upsertFromWatch(sess('L'), [ask('new')])
    r.markLaunched('L', 'u')
    expect(rows()).toEqual([['L', 'u'], ['N/agent-a', 'u'], ['L', 'u']])
    expect(r.all().filter((a) => a.kind === 'subagent')).toHaveLength(2)
  })
  it('a session resumed again in a second pane leaves its helpers under the first', () => {
    const r = reg()
    r.markLaunched('L', 't')
    r.markLaunched('L2', 'u')
    const p = mk('proj/N/subagents/agent-a.jsonl')
    r.upsertFromWatch({ type: 'subagent', path: p, sessionId: 'N', agentId: 'agent-a' }, [say('x')])
    r.adopt('N', 'L')
    r.adopt('N', 'L2')
    expect(r.get('N/agent-a')).toMatchObject({ parentId: 'L', tab: 't' })
  })
  it('re-reading an older transcript after two /clears keeps the newer file', () => {
    const r = reg()
    r.markLaunched('L', 't')
    r.upsertFromWatch(sess('L'), [ask('old')])
    const n1 = sess('N1')
    r.adopt('N1', 'L')
    r.upsertFromWatch(n1, [ask('one')])
    const n2 = sess('N2')
    r.adopt('N2', 'L')
    r.upsertFromWatch(n2, [ask('two')])
    r.upsertFromWatch(n1, [])
    expect(r.get('L')!.filePath).toBe(n2.path)
  })
  it('subagent without meta gets agentId title', () => {
    const r = reg()
    const p = mk('proj/s1/subagents/agent-y.jsonl')
    r.upsertFromWatch({ type: 'subagent', path: p, sessionId: 's1', agentId: 'agent-y' }, [])
    expect(r.get('s1/agent-y')).toMatchObject({ title: 'agent-y', status: 'running' })
  })
  it('ignores_stale_sessions', () => {
    const r = reg()
    const p = mk('proj/old.jsonl', NOW - 11 * 60_000)
    const e = { type: 'session' as const, path: p, sessionId: 'old' }
    r.upsertFromWatch(e, [say('hi')])
    expect(r.all()).toHaveLength(0)
    fs.utimesSync(p, NOW / 1000, NOW / 1000)
    r.upsertFromWatch(e, [say('hi')])
    expect(r.get('old')).toBeDefined()
  })
  it('freecook_kind and linking, no duplicate adds', () => {
    const r = reg()
    const added: string[] = []
    r.on('agent-added', (a) => added.push(a.id))
    const pp = mk('proj/parent-1.jsonl')
    r.markLaunched('parent-1', 'my-app')
    r.upsertFromWatch({ type: 'session', path: pp, sessionId: 'parent-1' }, fx('parent-launches-cook.jsonl'))
    expect(r.get('parent-1')).toMatchObject({ kind: 'launched', steerable: true, tab: 'my-app' })
    const cp = mk('profiles/free/projects/p/cook-1.jsonl')
    const e = { type: 'session' as const, path: cp, sessionId: 'cook-1' }
    r.upsertFromWatch(e, fx('cook.jsonl'))
    r.upsertFromWatch(e, [])
    expect(r.get('cook-1')).toMatchObject({ kind: 'freecook', steerable: false, parentId: 'parent-1', tab: 'my-app' })
    expect(added).toEqual(['parent-1', 'cook-1'])
    expect(r.get('cook-1')!.lastActivity).toBe(Date.parse('2026-12-10T10:00:05.000Z'))
  })
  it('keeps first meta; unlinked sdk-cli goes to Background; outside uses cwd', () => {
    const r = reg()
    const meta = (cwd: string, entrypoint: string) => ({ kind: 'meta' as const, cwd, entrypoint, ts: 1 })
    const a = mk('proj/a.jsonl')
    r.upsertFromWatch({ type: 'session', path: a, sessionId: 'a' }, [meta('C:\\x\\Foo', 'cli'), meta('C:\\y', 'sdk-cli'), say('hi')])
    expect(r.get('a')).toMatchObject({ kind: 'outside', tab: 'foo' })
    const b = mk('proj/b.jsonl')
    r.upsertFromWatch({ type: 'session', path: b, sessionId: 'b' }, [meta('C:\\x', 'sdk-cli'), say('hi')])
    expect(r.get('b')!.tab).toBe('Background')
  })
  it('links_cook_seen_before_parent', () => {
    const r = reg()
    const updated: string[] = []
    r.on('agent-updated', (a) => updated.push(a.id))
    const cp = mk('profiles/free/projects/p/cook-1.jsonl')
    r.upsertFromWatch({ type: 'session', path: cp, sessionId: 'cook-1' }, fx('cook.jsonl'))
    expect(r.get('cook-1')).toMatchObject({ tab: 'Background', parentId: undefined })
    updated.length = 0
    r.markLaunched('parent-1', 'my-app')
    const pp = mk('proj/parent-1.jsonl')
    r.upsertFromWatch({ type: 'session', path: pp, sessionId: 'parent-1' }, fx('parent-launches-cook.jsonl'))
    expect(r.get('cook-1')).toMatchObject({ parentId: 'parent-1', tab: 'my-app' })
    expect(updated.filter((i) => i === 'cook-1')).toHaveLength(1)
  })
  it('cook with no matching call stays unlinked in Background', () => {
    const r = reg()
    const cp = mk('profiles/free/projects/p/cook-1.jsonl')
    r.upsertFromWatch({ type: 'session', path: cp, sessionId: 'cook-1' }, fx('cook.jsonl'))
    const pp = mk('proj/other.jsonl')
    r.upsertFromWatch({ type: 'session', path: pp, sessionId: 'other' }, [
      { kind: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' }, ts: Date.parse('2026-12-10T10:00:00.000Z') }
    ])
    expect(r.get('cook-1')).toMatchObject({ tab: 'Background', parentId: undefined })
  })
  describe('blank and duplicate panes', () => {
    const caveat = ask('<local-command-caveat>The command below was run directly in the')
    const clear = ask('<command-name>/clear</command-name>')
    const listen = (r: Registry) => {
      const log = { added: [] as string[], events: [] as string[] }
      r.on('agent-added', (a) => log.added.push(a.id))
      r.on('events', (id) => log.events.push(id))
      return log
    }
    it('session with only /clear records is never announced', () => {
      const r = reg()
      const log = listen(r)
      r.upsertFromWatch(sess('N'), [caveat, clear])
      expect(log.added).toEqual([])
      expect(r.all()).toEqual([])
      expect(r.get('N')).toBeDefined()
    })
    it('announced on the first real prompt, titled by it', () => {
      const r = reg()
      const log = listen(r)
      r.upsertFromWatch(sess('N'), [caveat, clear])
      r.upsertFromWatch(sess('N'), [ask('Fix the login page')])
      expect(log.added).toEqual(['N'])
      expect(r.all().map((a) => a.title)).toEqual(['Fix the login page'])
    })
    it('a launched session is announced at once', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [clear])
      expect(r.all().map((a) => a.id)).toEqual(['L'])
    })
    it('startedAt: the launch time for a launched pane (kept through adopt), else the first record', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [ask('first', 5000), ask('later', 9000)])
      expect(r.get('L')!.startedAt).toBe(NOW)
      r.adopt('N', 'L')
      r.upsertFromWatch(sess('N'), [caveat, ask('New work', 20_000)])
      expect(r.get('L')!.startedAt).toBe(NOW)
      r.upsertFromWatch(sess('O'), [ask('hi', 7000), ask('more', 6000)])
      expect(r.get('O')!.startedAt).toBe(6000)
      r.upsertFromWatch(sess('O'), [ask('even earlier', 100)])
      expect(r.get('O')!.startedAt).toBe(6000) // fixed by the first records seen
    })
    it('startedAt: a subagent of a launched pane starts at its own first record', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [ask('go', 5000)])
      const p = mk('proj/L/subagents/agent-q.jsonl')
      r.upsertFromWatch({ type: 'subagent', path: p, sessionId: 'L', agentId: 'agent-q' }, [say('sub', 8000)])
      expect(r.get('L/agent-q')!.startedAt).toBe(8000)
      expect(r.get('L')!.startedAt).toBe(NOW)
    })
    it('startedAt: untimed records (ts 0) are ignored, even in a huge batch', () => {
      const r = reg()
      r.upsertFromWatch(sess('U'), [ask('hi', 0), ...Array.from({ length: 200_000 }, (_, i) => say('x', 9000 + i))])
      expect(r.get('U')!.startedAt).toBe(9000)
      r.upsertFromWatch(sess('V'), [ask('hi', 0)])
      expect(r.get('V')?.startedAt).toBeUndefined()
      r.upsertFromWatch(sess('V'), [say('later', 7000)])
      expect(r.get('V')!.startedAt).toBe(7000)
    })
    it('startedAt: a session that was running becomes launched', () => {
      const r = reg()
      r.upsertFromWatch(sess('P'), [ask('hi', 4000)])
      r.markLaunched('P', 't')
      expect(r.get('P')!.startedAt).toBe(NOW)
    })
    it('adopt sends a cleared session to its launched pane', () => {
      const r = reg()
      const log = listen(r)
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [ask('old prompt')])
      r.adopt('N', 'L')
      const n = sess('N')
      r.upsertFromWatch(n, [caveat, ask('New work')])
      expect(r.all().map((a) => a.id)).toEqual(['L'])
      expect(log.added).toEqual(['L'])
      expect(log.events.at(-1)).toBe('L')
      expect(r.get('L')).toMatchObject({ filePath: n.path, title: 'New work', kind: 'launched' })
      expect(r.get('N')).toBeUndefined()
    })
    it('adopt works when the hook comes after the new file was seen', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [ask('old prompt')])
      const n = sess('N')
      r.upsertFromWatch(n, [caveat, clear])
      r.adopt('N', 'L')
      expect(r.get('N')).toBeUndefined()
      expect(r.get('L')!.filePath).toBe(n.path)
      r.upsertFromWatch(n, [ask('New work')])
      expect(r.get('L')!.title).toBe('New work')
      expect(r.all()).toHaveLength(1)
    })
    it('subagent of an adopted session', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.adopt('N', 'L')
      const p = mk('proj/N/subagents/agent-x.jsonl')
      r.upsertFromWatch({ type: 'subagent', path: p, sessionId: 'N', agentId: 'agent-x' }, [])
      expect(r.get('L/agent-x')).toMatchObject({ kind: 'subagent', parentId: 'L' })
      expect(r.get('N/agent-x')).toBeUndefined()
    })
    it('adopt of an announced session (/resume): it is done, later events go to the launched pane', () => {
      const r = reg()
      const log = listen(r)
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [ask('old prompt')])
      r.upsertFromWatch(sess('N'), [ask('Resumed work')])
      expect(r.get('N')!.status).toBe('running')
      r.adopt('N', 'L')
      expect(r.get('N')!.status).toBe('done')
      log.events.length = 0
      r.upsertFromWatch(sess('N'), [say('more')])
      expect(log.events).toEqual(['L'])
      expect(r.get('L')!.title).toBe('Resumed work')
    })
    it('adopt never closes a session that is open in another launched pane', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.markLaunched('M', 'u')
      r.upsertFromWatch(sess('M'), [ask('other')])
      r.adopt('M', 'L')
      expect(r.get('M')!.status).toBe('running')
      const log = listen(r)
      r.upsertFromWatch(sess('M'), [say('still here')])
      expect(log.events).toEqual(['M'])
    })
    it('adopt is idempotent and ignores a launched pane that went back to its own id', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [ask('old prompt')])
      r.adopt('L', 'L')
      r.adopt('N', 'L')
      r.upsertFromWatch(sess('N'), [ask('New work')])
      r.adopt('N', 'L')
      expect(r.get('L')!.title).toBe('New work')
      expect(r.get('L')!.status).toBe('running')
    })
    it('an exited launched session can be adopted', () => {
      const r = reg()
      r.markLaunched('L1', 't')
      r.markLaunched('L2', 'u')
      r.upsertFromWatch(sess('L1'), [ask('first')])
      r.upsertFromWatch(sess('L2'), [ask('second')])
      r.markExited('L1')
      r.adopt('L1', 'L2')
      const log = listen(r)
      r.upsertFromWatch(sess('L1'), [say('resumed')])
      expect(log.events).toEqual(['L2'])
    })
    it('clear twice: events of the second new session arrive as the launched id', () => {
      const r = reg()
      r.markLaunched('L', 't')
      r.upsertFromWatch(sess('L'), [ask('old')])
      r.adopt('N1', 'L')
      r.upsertFromWatch(sess('N1'), [ask('one')])
      r.adopt('N2', 'L')
      const log = listen(r)
      r.upsertFromWatch(sess('N2'), [ask('two')])
      expect(log.events).toEqual(['L'])
      expect(r.all().map((a) => a.id)).toEqual(['L'])
      expect(r.get('L')!.title).toBe('two')
    })
    describe('aliases end with their pane', () => {
      const setup = (seen: 'never' | 'announced') => {
        const r = reg()
        r.markLaunched('L', 't')
        r.upsertFromWatch(sess('L'), [ask('old')])
        if (seen === 'announced') r.upsertFromWatch(sess('N'), [ask('Resumed work')])
        r.adopt('N', 'L')
        r.markExited('L')
        return r
      }
      it('never announced: a new prompt makes its own running outside agent', () => {
        const r = setup('never')
        const log = listen(r)
        r.upsertFromWatch(sess('N'), [ask('Next prompt')])
        expect(log.events).toEqual(['N'])
        expect(r.all().find((a) => a.id === 'N')).toMatchObject({ kind: 'outside', status: 'running', title: 'Next prompt' })
      })
      it('set to done by adopt: new visible events set it running again', () => {
        const r = setup('announced')
        expect(r.get('N')!.status).toBe('done')
        const log = listen(r)
        r.upsertFromWatch(sess('N'), [])
        expect(r.get('N')!.status).toBe('done')
        r.upsertFromWatch(sess('N'), [say('more')])
        expect(log.events).toEqual(['N'])
        expect(r.get('N')).toMatchObject({ kind: 'outside', status: 'running' })
      })
    })
  })
  it('session model comes from usage records', () => {
    const r = reg()
    const usage = (model: string): AgentEvent => ({ kind: 'usage', model, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, ts: 1 } as AgentEvent)
    r.upsertFromWatch(sess('s1'), [say('hi'), usage('claude-sonnet-5'), usage('claude-opus-5-5'), usage('<synthetic>')])
    expect(r.get('s1')!.model).toBe('claude-opus-5-5')
    r.upsertFromWatch(sess('s1'), [usage('gpt-5.2-codex'), usage('')]) // any company's name is kept
    expect(r.get('s1')!.model).toBe('gpt-5.2-codex')
  })
  it('nested subagent hangs under the agent that called it, in either arrival order', () => {
    const call: AgentEvent = { kind: 'tool_use', id: 'tu1', name: 'Agent', input: {}, ts: 1 }
    const sub = (n: string) => ({ type: 'subagent' as const, path: mk(`proj/s1/subagents/agent-${n}.jsonl`), sessionId: 's1', agentId: `agent-${n}` })
    const meta = { description: 'B', toolUseId: 'tu1' }
    const r1 = reg()
    r1.upsertFromWatch(sub('a'), [call])
    r1.upsertFromWatch(sub('b'), [], meta)
    expect(r1.get('s1/agent-b')!.parentId).toBe('s1/agent-a')
    const r2 = reg()
    const updated: string[] = []
    r2.on('agent-updated', (a) => updated.push(a.id))
    r2.upsertFromWatch(sub('b'), [say('x')], meta)
    expect(r2.get('s1/agent-b')!.parentId).toBe('s1')
    r2.upsertFromWatch(sub('a'), [call])
    expect(r2.get('s1/agent-b')!.parentId).toBe('s1/agent-a')
    expect(updated).toContain('s1/agent-b')
  })
})

describe('Registry: session ids', () => {
  it('passes the transcript session id along with a pane that changed conversation', () => {
    const r = reg()
    const got: [string, string][] = []
    r.on('events', (id: string, _evs: AgentEvent[], session: string) => got.push([id, session]))
    r.markLaunched('L', 't')
    r.adopt('N', 'L')
    r.upsertFromWatch(sess('N'), [ask('also this', 1000)])
    expect(got).toEqual([['L', 'N']])
  })
})

describe('Registry: waiting for the owner', () => {
  const call = (id: string): AgentEvent => ({ kind: 'tool_use', id, name: 'Bash', input: {}, ts: NOW + 1 })
  const result = (toolUseId: string): AgentEvent => ({ kind: 'tool_result', toolUseId, text: 'ok', isError: false, ts: NOW + 1 })
  const cookFile = (n: string) => ({ type: 'subagent' as const, path: mk(`proj/L/subagents/agent-${n}.jsonl`), sessionId: 'L', agentId: `agent-${n}` })
  const setup = () => {
    const r = reg()
    const resumed: string[] = []
    r.on('resumed', (id: string) => resumed.push(id))
    r.markLaunched('L', 't')
    r.upsertFromWatch(sess('L'), [ask('go')])
    const chef = (...e: AgentEvent[]) => r.upsertFromWatch(sess('L'), e)
    const cook = (n: string, e: AgentEvent[], meta?: object) => r.upsertFromWatch(cookFile(n), e, meta)
    const notice = () => r.hookStatus('L', 'needs-you', 'Notification')
    const status = () => r.get('L')!.status
    return { r, resumed, chef, cook, notice, status }
  }

  it("keeps a cook's question while the chef writes on, stops, or hears from another cook", () => {
    const { r, resumed, chef, cook, notice, status } = setup()
    cook('h', [call('h1')])
    notice()
    chef(call('c1'), result('c1'), say('going on', NOW + 1))
    expect(status()).toBe('needs-you')
    expect(r.hookStatus('L', 'idle', 'Stop')).toBe(false)
    expect(r.hookStatus('L', 'running', 'UserPromptSubmit')).toBe(false)
    expect(status()).toBe('needs-you')
    cook('h', [result('h1')])
    expect(status()).toBe('running') // the last thing the chef said it was doing
    expect(resumed).toEqual(['L'])
  })

  it('waits for every call open at the notice; a cook that finished has none', () => {
    const { chef, cook, notice, status } = setup()
    chef(call('c1'))
    cook('h', [call('h1')])
    notice()
    chef(result('c1'))
    expect(status()).toBe('needs-you')
    cook('h', [], { finished: true })
    expect(status()).toBe('running')
  })

  it('takes the Stop it held once the question closes', () => {
    const { r, cook, notice, status } = setup()
    cook('h', [call('h1')])
    notice()
    r.hookStatus('L', 'idle', 'Stop')
    notice()
    cook('h', [result('h1')])
    expect(status()).toBe('idle')
  })

  it("lets the chef's own Stop end its own question", () => {
    const { r, chef, notice, status } = setup()
    chef(call('c1'))
    notice()
    expect(r.hookStatus('L', 'idle', 'Stop')).toBe(true)
    expect(status()).toBe('idle')
  })

  it('does not count a helper call that has started as the one being asked about', () => {
    const { r, chef, cook, notice } = setup()
    chef(call('a1'))
    cook('f', [call('f1')], { toolUseId: 'a1' })
    notice()
    cook('f', [result('f1')])
    expect(r.get('L')!.status).toBe('running')
  })

  // real Claude: a message sent into an open prompt fires UserPromptSubmit, and the notice is sent again
  it("keeps the chef's own question when a message is sent into the prompt", () => {
    const { r, chef, notice, status } = setup()
    chef(call('c1'))
    notice()
    expect(r.hookStatus('L', 'running', 'UserPromptSubmit')).toBe(false)
    expect(status()).toBe('needs-you')
    chef(result('c1'))
    expect(status()).toBe('running')
  })

  it('says it asked again only when another call is waiting, not for a repeated notice', () => {
    const { r, cook, notice } = setup()
    let again = 0
    r.on('asked-again', () => again++)
    cook('h', [call('h1')])
    notice()
    notice()
    expect(again).toBe(0)
    cook('k', [call('k1')])
    notice()
    expect(again).toBe(1)
  })

  it('with no open call known, ends on a result, or on a Stop with no cook going', () => {
    const { r, chef, cook, notice, status } = setup()
    cook('h', [say('x')])
    notice()
    expect(r.hookStatus('L', 'idle', 'Stop')).toBe(false)
    chef(call('c1'), result('c1'))
    expect(status()).toBe('idle')
    cook('h', [], { finished: true })
    notice()
    expect(r.hookStatus('L', 'idle', 'Stop')).toBe(true)
  })

  it("a session start, also after a compaction, leaves a cook's question open", () => {
    const { r, cook, notice, status } = setup()
    cook('h', [call('h1')])
    notice()
    expect(r.hookStatus('L', 'running', 'SessionStart')).toBe(false)
    expect(status()).toBe('needs-you')
  })

  it('a finished cook that gets a message is back at work: its meta loses "finished"', () => {
    const { r, cook } = setup()
    cook('h', [say('done')], { finished: true })
    cook('h', [], {})
    expect(r.get('L/agent-h')!.status).toBe('running')
  })

  it('leaves a long-open call out of a new question', () => {
    const { chef, cook, notice, status } = setup()
    cook('dead', [{ ...call('d1'), ts: NOW - STALE_MS - 1 }])
    chef(call('c1'))
    notice()
    chef(result('c1'))
    expect(status()).toBe('running')
  })

  it('a refusal, which fires no hook, leaves the chef idle', () => {
    const { chef, notice, status } = setup()
    chef(call('c1'))
    notice()
    chef(result('c1'), ask('[Request interrupted by user for tool use]', NOW + 1))
    expect(status()).toBe('idle')
  })

  // real Claude: /clear leaves a background cook running, in the new session's folder under the same agent id
  it('keeps one cook and its question across /clear, whichever is seen first', () => {
    for (const hookFirst of [true, false]) {
      const { r, cook, notice, status } = setup()
      r.adopt('N', 'L')
      const moved = (session: string, e: AgentEvent[], meta?: object) =>
        r.upsertFromWatch({ type: 'subagent', path: mk(`proj/${session}/subagents/agent-h.jsonl`), sessionId: session, agentId: 'agent-h' }, e, meta)
      moved('N', [call('h1')])
      notice()
      if (hookFirst) r.adopt('M', 'L')
      moved('M', [say('still here')], {})
      r.adopt('M', 'L')
      expect(r.hookStatus('L', 'running', 'SessionStart')).toBe(false)
      expect(status()).toBe('needs-you')
      moved('M', [result('h1')])
      expect(status()).toBe('running')
      moved('M', [], { finished: true })
      expect(r.all().filter((a) => a.kind === 'subagent').map((a) => a.status)).toEqual(['done'])
      cook('other', [say('x')])
    }
  })

  it('a cook goes with the session it writes in now, and an older file never takes it back', () => {
    const { r, cook } = setup()
    const moved = (e: AgentEvent[], meta?: object) =>
      r.upsertFromWatch({ type: 'subagent', path: mk('proj/N/subagents/agent-h.jsonl'), sessionId: 'N', agentId: 'agent-h' }, e, meta)
    cook('h', [say('before the clear', NOW - 9)])
    r.adopt('N', 'L')
    moved([say('after it', NOW - 5)])
    r.markExited('L')
    r.markLaunched('M', 't')
    r.upsertFromWatch(sess('M'), [ask('x')])
    r.adopt('N', 'M')
    moved([{ ...call('h2'), ts: NOW + 1 }])
    r.hookStatus('M', 'needs-you', 'Notification')
    expect(r.hookStatus('M', 'idle', 'Stop')).toBe(false)
    moved([result('h2')], { finished: true })
    cook('h', [say('read late', NOW - 9)], {}) // the file /clear left behind: unfinished for good
    expect(r.get('L/agent-h')).toMatchObject({ status: 'done', parentId: 'M' })
  })

  it("a moved cook's next meta does not give it back to the ended chef; a cook of a cook keeps its parent", () => {
    const { r, chef, cook } = setup()
    const moved = (e: AgentEvent[], meta?: object) =>
      r.upsertFromWatch({ type: 'subagent', path: mk('proj/N/subagents/agent-h.jsonl'), sessionId: 'N', agentId: 'agent-h' }, e, meta)
    chef({ ...call('a1'), name: 'Agent' })
    cook('h', [{ ...call('g1'), name: 'Agent' }], { toolUseId: 'a1' })
    cook('g', [say('x')], { toolUseId: 'g1' })
    r.adopt('N', 'L')
    moved([say('after the clear', NOW - 5)])
    r.markExited('L')
    r.markLaunched('M', 't')
    r.upsertFromWatch(sess('M'), [ask('x')])
    r.adopt('N', 'M')
    moved([say('messaged', NOW + 1)])
    moved([], { toolUseId: 'a1' })
    cook('g', [], { toolUseId: 'g1' })
    expect(r.get('L/agent-h')!.parentId).toBe('M')
    expect(r.get('L/agent-g')!.parentId).toBe('L/agent-h')
  })

  it('finds the conversation a pane held last after that pane ended', () => {
    const { r } = setup()
    r.adopt('N', 'L')
    r.markExited('L')
    r.markLaunched('P', 't')
    r.upsertFromWatch(sess('P'), [ask('x')])
    r.adopt('N', 'P')
    expect(r.holder('L')!.id).toBe('P')
  })

  it('goes back to idle if the chef was idle when a cook asked', () => {
    const { r, cook, notice, status } = setup()
    r.hookStatus('L', 'idle', 'Stop')
    cook('h', [call('h1')])
    notice()
    cook('h', [result('h1')])
    expect(status()).toBe('idle')
  })
})

describe('Registry: a chef whose process ended', () => {
  it('finishes the cooks below it at any depth, and only those', () => {
    const r = reg()
    const sub = (s: string, n: string) => ({ type: 'subagent' as const, path: mk(`proj/${s}/subagents/agent-${n}.jsonl`), sessionId: s, agentId: `agent-${n}` })
    for (const l of ['L', 'M']) (r.markLaunched(l, 't'), r.upsertFromWatch(sess(l), [ask('go')]))
    r.upsertFromWatch(sub('L', 'a'), [{ kind: 'tool_use', id: 'tu1', name: 'Agent', input: {}, ts: 1 }])
    r.upsertFromWatch(sub('L', 'b'), [say('x')], { toolUseId: 'tu1' })
    r.upsertFromWatch(sub('M', 'c'), [say('x')])
    r.markExited('L')
    const status = (id: string) => r.get(id)!.status
    expect(['L/agent-a', 'L/agent-b', 'M/agent-c'].map(status)).toEqual(['done', 'done', 'running'])
    // a late last line or meta does not bring one back; a newer line does (its session goes on elsewhere)
    r.upsertFromWatch(sub('L', 'b'), [say('last words', NOW - 1)], { toolUseId: 'tu1' })
    expect(status('L/agent-b')).toBe('done')
    r.upsertFromWatch(sub('L', 'a'), [say('back', NOW + 1)])
    expect(status('L/agent-a')).toBe('running')
  })
})

describe('Registry: the end of a turn', () => {
  const end = (ts: number): AgentEvent => ({ kind: 'turn_end', ts })
  const tool = (ts: number): AgentEvent => ({ kind: 'tool_use', id: 't' + ts, name: 'Read', input: {}, ts })
  const setup = () => {
    const r = reg()
    const chef = (...e: AgentEvent[]) => r.upsertFromWatch(sess('o'), e)
    const status = () => r.get('o')!.status
    return { r, chef, status }
  }

  it('makes a watched chef idle, until it is heard from again', () => {
    const { r, chef, status } = setup()
    const seen: AgentEvent[] = []
    r.on('events', (_id: string, e: AgentEvent[]) => seen.push(...e))
    chef(ask('fix it', 10), say('done', 20), end(21))
    expect(status()).toBe('idle')
    expect(r.get('o')!.lastActivity).toBe(20)
    expect(seen.map((e) => e.kind)).toEqual(['text', 'text']) // nothing downstream sees the line
    for (const [i, e] of [ask('and this', 30), say('a helper woke me', 50), tool(70)].entries()) {
      chef(e)
      expect(status()).toBe('running')
      chef(end(e.ts + 1))
      expect(status(), String(i)).toBe('idle')
    }
  })

  it('goes by the newest time, never by the order of arrival', () => {
    const { chef, status } = setup()
    chef(ask('fix it', 10), end(21), say('on it', 30), end(5))
    expect(status()).toBe('running')
    chef(end(40))
    chef(say('older', 35), ask('<command-name>/model</command-name>', 41), ask('injected', 42))
    expect(status()).toBe('running') // the last one is a real message
    chef(end(50))
    chef({ kind: 'text', role: 'user', text: 'skill text', ts: 60, meta: true }, ask('<task-notification>x</task-notification>', 61))
    expect(status()).toBe('idle')
  })

  it('counts a turn end that shares the last reply\'s time and is read later', () => {
    const { chef, status } = setup()
    chef(ask('fix it', 10), say('done', 20))
    chef(end(20))
    expect(status()).toBe('idle')
  })

  it('comes back after an interrupt', () => {
    const { chef, status } = setup()
    chef(ask('fix it', 10), ask('[Request interrupted by user]', 20))
    expect(status()).toBe('idle')
    chef(say('going on', 30))
    expect(status()).toBe('running')
  })

  it('never clears an open question', () => {
    const { r, chef, status } = setup()
    chef(ask('go', NOW))
    r.hookStatus('o', 'needs-you', 'Notification')
    chef(end(NOW + 1))
    expect(status()).toBe('needs-you')
    chef({ kind: 'tool_result', toolUseId: 'x', text: '', isError: false, ts: NOW + 2 })
    expect(status()).toBe('idle') // answered: it takes what the transcript said
  })

  it('changes nothing for a launched chef or a helper', () => {
    const r = reg()
    r.markLaunched('L', 't')
    r.upsertFromWatch(sess('L'), [ask('go', 1), end(2)])
    expect(r.get('L')!.status).toBe('running')
    r.upsertFromWatch({ type: 'subagent', path: mk('proj/L/subagents/agent-a.jsonl'), sessionId: 'L', agentId: 'agent-a' }, [say('x', 1), end(2)])
    expect(r.get('L/agent-a')!.status).toBe('running')
  })
})

describe('Registry: turns that end without a turn_duration line', () => {
  // as Claude writes them: a short turn has no turn_duration line, and /exit adds only wrapper lines
  const line = (type: 'user' | 'assistant', content: unknown, s: number, extra: object = {}, stop_reason: string | null = null): AgentEvent[] =>
    parseLine(JSON.stringify({ type, timestamp: new Date(NOW - 60_000 + s * 1000).toISOString(), message: { content, stop_reason }, ...extra }))
  const prompt = line('user', 'fix it', 1, { origin: { kind: 'human' } })
  const reply = line('assistant', [{ type: 'text', text: 'Done.' }], 2, {}, 'end_turn')
  const call = line('assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 999' } }], 3)
  const result = line('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }], 4)
  const exit = [
    ...line('user', '<local-command-caveat>Caveat</local-command-caveat>', 5, { isMeta: true }),
    ...line('user', '<command-name>/exit</command-name>', 5),
    ...line('user', '<local-command-stdout>Bye!</local-command-stdout>', 5)
  ]
  const replay = (events: AgentEvent[], written = NOW - 30_000) => {
    const r = reg()
    const s = { type: 'session' as const, sessionId: 's1', path: mk('proj/s1.jsonl', written) }
    r.upsertFromWatch(s, events)
    return { r, s, status: () => r.get('s1')!.status }
  }

  it.each([
    ['its answer', [...prompt, ...reply]],
    ['/exit after its answer', [...prompt, ...reply, ...exit]]
  ])('one that ended with %s is not working', (_n, events) => {
    expect(replay(events).status()).toBe('idle')
  })

  it.each([
    ['a prompt with no answer yet', [...reply, ...line('user', 'and this', 3, { origin: { kind: 'human' } })]],
    ['a call with no result (it may run for long)', [...prompt, ...reply, ...call]],
    ['a result Claude has not answered yet', [...prompt, ...call, ...result]]
  ])('one that ends with %s still counts as working', (_n, events) => {
    expect(replay(events).status()).toBe('running')
  })

  it('one that goes on works again, with a call or with words', () => {
    for (const next of [call, line('assistant', [{ type: 'text', text: 'More.' }], 9)]) {
      const { r, s, status } = replay([...prompt, ...reply])
      r.upsertFromWatch(s, next)
      expect(status()).toBe('running')
    }
  })

  it('words before a call do not end the turn; the last answer does, also while Kitchen runs', () => {
    const { r, s, status } = replay([...prompt, ...line('assistant', [{ type: 'text', text: 'Let me look.' }], 2, {}, 'tool_use')], NOW)
    expect(status()).toBe('running')
    r.upsertFromWatch(s, line('assistant', [{ type: 'text', text: 'Done.' }], 3, {}, 'end_turn'))
    expect(status()).toBe('idle')
  })
})
