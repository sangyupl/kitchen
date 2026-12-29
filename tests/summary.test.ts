import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import { buildSummaryInput, callEnv, parseSummary, removeCallDir, runSummary as runClaude, Summarizer } from '../src/main/summary'
import type { AgentEvent, Summary } from '../src/shared/types'

const say = (text: string, ts = 1, role: 'user' | 'assistant' = 'assistant'): AgentEvent => ({ kind: 'text', role, text, ts })
const S: Summary = { doing: 'd', now: 'n', next: 'x' }

describe('buildSummaryInput', () => {
  it('stays within 8000 characters, keeps the task and the newest event, drops the oldest', () => {
    const evs = Array.from({ length: 300 }, (_, i) => say(`event-${i} ` + 'w'.repeat(590), i))
    const out = buildSummaryInput(['Fix the login page'], [], evs)
    expect(out.length).toBeLessThanOrEqual(8000)
    expect(out).toContain('Fix the login page')
    expect(out).toContain('event-299 ')
    expect(out).not.toContain('event-0 ')
  })
  it('leaves hidden system texts out', () => {
    const out = buildSummaryInput(['task'], [], [say('<system-reminder>secret rules</system-reminder>', 1, 'user'), say('hello there', 2, 'user')])
    expect(out).not.toContain('secret rules')
    expect(out).toContain('hello there')
  })
  it('labels texts from other agents, not as the owner', () => {
    const out = buildSummaryInput([], [], [say('<agent-message from="x">please stop</agent-message>', 1, 'user')])
    expect(out).toContain('Message from another agent: <agent-message')
    expect(out).not.toContain('Owner: <agent-message')
  })
  it('lists the plan steps and cuts the task to 3000 characters, newest prompt first', () => {
    const out = buildSummaryInput(['a'.repeat(2500), 'b'.repeat(2500)], [{ list: 'l', task: 'Write tests', status: 'doing' }], [])
    expect(out).toContain('Write tests')
    expect(out).toContain('b'.repeat(2500))
    expect(out).not.toContain('a'.repeat(501))
  })
})

describe('parseSummary', () => {
  const body = JSON.stringify({ doing: 'Fixing the login', now: 'Reading code', next: '' })
  it('reads a result object', () => expect(parseSummary(JSON.stringify({ type: 'result', is_error: false, result: body }))).toEqual({ doing: 'Fixing the login', now: 'Reading code', next: '' }))
  it('reads an array of messages', () =>
    expect(parseSummary(JSON.stringify([{ type: 'system' }, { type: 'result', result: body }]))?.now).toBe('Reading code'))
  it('removes a code fence', () => expect(parseSummary(JSON.stringify({ type: 'result', result: '```json\n' + body + '\n```' }))?.doing).toBe('Fixing the login'))
  it.each([
    ['not json', 'nope'],
    ['result not json', JSON.stringify({ type: 'result', result: 'sorry' })],
    ['missing key', JSON.stringify({ type: 'result', result: '{"doing":"a","now":"b"}' })],
    ['number value', JSON.stringify({ type: 'result', result: '{"doing":"a","now":"b","next":3}' })],
    ['error result', JSON.stringify({ type: 'result', is_error: true, result: body })]
  ])('%s -> undefined', (_n, out) => expect(parseSummary(out)).toBeUndefined())
  it('cuts a long value to 160 plus an ellipsis', () => {
    const s = parseSummary(JSON.stringify({ type: 'result', result: JSON.stringify({ doing: 'x'.repeat(500), now: 'n', next: 'x' }) }))!
    expect(s.doing).toBe('x'.repeat(160) + '…')
  })
  it('keeps markup as literal text', () => expect(parseSummary(JSON.stringify({ type: 'result', result: '{"doing":"<b>hi</b>","now":"n","next":"x"}' }))?.doing).toBe('<b>hi</b>'))
})

describe('callEnv', () => {
  it('drops Kitchen settings and the provider redirect, keeps the rest', () => {
    const env = { KITCHEN_DEV: '1', ANTHROPIC_BASE_URL: 'u', ANTHROPIC_AUTH_TOKEN: 't', ANTHROPIC_API_KEY: 'k', PATH: 'p' }
    expect(callEnv(env)).toEqual({ ANTHROPIC_API_KEY: 'k', PATH: 'p' })
  })
})

describe('runClaude', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('a missing claude.exe is a failed call, not a crash', async () => {
    vi.stubEnv('PATH', '')
    vi.stubEnv('Path', '')
    await expect(runClaude('x')).rejects.toThrow()
  })
  it('removing the working folder never throws, even when a call still holds it', async () => {
    vi.stubEnv('PATH', '')
    vi.stubEnv('Path', '')
    await runClaude('x').catch(() => {}) // makes the folder
    const rm = vi.spyOn(fs, 'rmSync').mockImplementation(() => { throw new Error('EBUSY') })
    expect(() => removeCallDir()).not.toThrow()
    rm.mockRestore()
    removeCallDir()
  })
})

describe('keys in the log', () => {
  it('are blanked before anything is cut', () => {
    const key = 'sk-' + 'a1'.repeat(20)
    const s = buildSummaryInput(['x'.repeat(2990) + ' ' + key], [{ task: `use ${key}`, status: 'pending' }], [{ kind: 'text', role: 'assistant', text: `token ${key}`, ts: 1 }])
    expect(s).not.toContain('sk-a1')
    expect(s).toContain('(a key: not shown)')
  })
})

function rig(over: Partial<ConstructorParameters<typeof Summarizer>[0]> = {}) {
  let t = 1_000_000
  const jobs: { id: string; res: (s: string) => void; rej: (e: Error) => void }[] = []
  const emitted: [string, Summary][] = []
  const run = vi.fn((input: string) => new Promise<string>((res, rej) => jobs.push({ id: input, res, rej })))
  const ok = JSON.stringify({ type: 'result', result: JSON.stringify(S) })
  const sm = new Summarizer({ run, input: (id) => id, emit: (id, s) => emitted.push([id, s]), now: () => t, ...over })
  const adv = (ms: number): void => void (t += ms)
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
  return { sm, run, jobs, emitted, adv, ok, flush }
}

describe('Summarizer', () => {
  it('never runs an invisible agent', () => {
    const r = rig()
    r.sm.noteActivity('a')
    r.sm.tick()
    expect(r.run).not.toHaveBeenCalled()
  })
  it('two ticks within 60 s run once; activity plus 60 s runs again; no activity runs nothing', async () => {
    const r = rig()
    r.sm.setVisible(['a'])
    r.sm.noteActivity('a')
    r.sm.tick()
    r.jobs[0].res(r.ok)
    await r.flush()
    expect(r.emitted).toEqual([['a', S]])
    r.sm.noteActivity('a')
    r.adv(30_000)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(1)
    r.adv(30_000)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(2)
    r.jobs[1].res(r.ok)
    await r.flush()
    r.adv(120_000)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(2)
  })
  it('runs at most 2 at once; the third starts after one ends', async () => {
    const r = rig()
    r.sm.setVisible(['a', 'b', 'c'])
    for (const id of 'abc') r.sm.noteActivity(id)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(2)
    r.jobs[0].res(r.ok)
    await r.flush()
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(3)
  })
  it('a rejected run pauses everything for 5 minutes, then tries again', async () => {
    const r = rig()
    r.sm.setVisible(['a', 'b'])
    r.sm.noteActivity('a')
    r.sm.tick()
    r.jobs[0].rej(new Error('boom'))
    await r.flush()
    expect(r.emitted).toEqual([])
    r.sm.noteActivity('b')
    r.adv(299_000)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(1)
    r.adv(2_000)
    r.sm.tick()
    expect(r.jobs.map((j) => j.id)).toEqual(['a', 'a', 'b'])
  })
  it('an unusable answer is a failure too', async () => {
    const r = rig()
    r.sm.setVisible(['a'])
    r.sm.noteActivity('a')
    r.sm.tick()
    r.jobs[0].res('garbage')
    await r.flush()
    expect(r.emitted).toEqual([])
    r.adv(61_000)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(1)
  })
  it('forget during a run means no emit', async () => {
    const r = rig()
    r.sm.setVisible(['a'])
    r.sm.noteActivity('a')
    r.sm.tick()
    r.sm.forget('a')
    r.jobs[0].res(r.ok)
    await r.flush()
    expect(r.emitted).toEqual([])
  })
  it('setVisible keeps at most 32 ids and ignores junk; an unknown id is never run', () => {
    const r = rig({ live: (id) => id !== 'gone' })
    r.sm.setVisible('nope' as never)
    r.sm.setVisible(['gone', 5 as never, ...Array.from({ length: 40 }, (_, i) => 'a' + i)])
    r.sm.noteActivity('gone')
    for (let i = 0; i < 40; i++) r.sm.noteActivity('a' + i)
    r.sm.tick()
    expect(r.jobs.map((j) => j.id)).toEqual(['a0', 'a1'])
    r.jobs.forEach((j) => j.res(r.ok))
  })
  it('a finished agent is not summarized', () => {
    const r = rig({ live: () => false })
    r.sm.setVisible(['a'])
    r.sm.noteActivity('a')
    r.sm.tick()
    expect(r.run).not.toHaveBeenCalled()
  })
  it('turned off: nothing starts, a running answer is dropped; turned on again it resumes', async () => {
    const r = rig()
    r.sm.setVisible(['a'])
    r.sm.noteActivity('a')
    r.sm.tick()
    r.sm.setEnabled(false)
    r.jobs[0].res(r.ok)
    await r.flush()
    expect(r.emitted).toEqual([])
    r.sm.noteActivity('a')
    r.adv(61_000)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(1)
    r.sm.setEnabled(true)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(2)
  })
  it('a finished agent stays visible, so it is summarized again once it revives', () => {
    let live = false
    const r = rig({ live: () => live })
    r.sm.setVisible(['a'])
    r.sm.noteActivity('a')
    r.sm.tick()
    expect(r.run).not.toHaveBeenCalled()
    live = true
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(1)
  })
  describe('the limits hold whatever happens meanwhile', () => {
    it('at most 2 unsettled calls, also after forget', async () => {
      const r = rig()
      r.sm.setVisible(['a', 'b', 'c'])
      for (const id of 'abc') r.sm.noteActivity(id)
      r.sm.tick()
      r.sm.forget('a')
      r.sm.noteActivity('c')
      r.sm.tick()
      expect(r.run).toHaveBeenCalledTimes(2)
      r.jobs[0].res(r.ok)
      await r.flush()
      expect(r.emitted).toEqual([]) // the forgotten answer is thrown away
      r.sm.tick()
      expect(r.run).toHaveBeenCalledTimes(3)
    })
    it('forget then activity within 60 s starts nothing; after 60 s one run', async () => {
      const r = rig()
      r.sm.setVisible(['a'])
      r.sm.noteActivity('a')
      r.sm.tick()
      r.jobs[0].res(r.ok)
      await r.flush()
      r.sm.forget('a')
      r.sm.noteActivity('a')
      r.adv(30_000)
      r.sm.tick()
      expect(r.run).toHaveBeenCalledTimes(1)
      r.adv(31_000)
      r.sm.tick()
      expect(r.run).toHaveBeenCalledTimes(2)
    })
    it('off and on with a call still unsettled: it still counts, and its agent is not started twice', async () => {
      const r = rig()
      r.sm.setVisible(['a', 'b', 'c'])
      r.sm.noteActivity('a')
      r.sm.noteActivity('b')
      r.sm.tick()
      r.sm.setEnabled(false)
      r.sm.setEnabled(true)
      r.sm.noteActivity('c')
      r.sm.tick()
      expect(r.run).toHaveBeenCalledTimes(2)
      r.adv(61_000)
      r.sm.tick()
      expect(r.run).toHaveBeenCalledTimes(2) // a and b still unsettled
      r.jobs[0].rej(new Error('x')) // settles; this old answer does not pause anything
      await r.flush()
      r.sm.tick()
      expect(r.run).toHaveBeenCalledTimes(3)
    })
  })
  it('an all-empty answer is not emitted and does not pause the others', async () => {
    const r = rig()
    r.sm.setVisible(['a', 'b'])
    r.sm.noteActivity('a')
    r.sm.tick()
    r.jobs[0].res(JSON.stringify({ type: 'result', result: '{"doing":"","now":" ","next":"\\n"}' }))
    await r.flush()
    expect(r.emitted).toEqual([])
    r.sm.noteActivity('b')
    r.sm.tick()
    expect(r.jobs.map((j) => j.id)).toEqual(['a', 'b'])
    r.sm.noteActivity('a')
    r.adv(30_000)
    r.sm.tick()
    expect(r.run).toHaveBeenCalledTimes(2) // the 60 s gap still applies
  })
})
