import { describe, it, expect } from 'vitest'
import { buildTree, shortModel, projectName, age, statusSummary, clock, working, statusParts } from '../../src/renderer/tree-model'
import { QUIET_MS } from '../../src/renderer/grid-layout'
import type { Agent } from '../../src/shared/types'

const mk = (id: string, tab = 'p', parentId?: string): Agent => ({
  id, kind: parentId ? 'subagent' : 'launched', steerable: !parentId, parentId, title: id, tab,
  status: 'running', filePath: id, lastActivity: 0
})
const ids = (ns: { agent: Agent }[]): string[] => ns.map((n) => n.agent.id)

describe('buildTree', () => {
  it('empty input -> no projects', () => expect(buildTree([])).toEqual([]))
  it('nests 3 levels deep', () => {
    const [p] = buildTree([mk('a'), mk('b', 'p', 'a'), mk('c', 'p', 'b'), mk('d', 'p', 'a')])
    expect(p.count).toBe(4)
    expect(ids(p.roots)).toEqual(['a'])
    expect(ids(p.roots[0].children)).toEqual(['b', 'd'])
    expect(ids(p.roots[0].children[0].children)).toEqual(['c'])
  })
  it('orphan child sits under the project root, then re-parents when the parent arrives', () => {
    const child = mk('c', 'p', 'a')
    expect(ids(buildTree([child])[0].roots)).toEqual(['c'])
    const [p] = buildTree([child, mk('a')])
    expect(ids(p.roots)).toEqual(['a'])
    expect(ids(p.roots[0].children)).toEqual(['c'])
  })
  it('projects alphabetical, Background last', () => {
    expect(buildTree([mk('1', 'Background'), mk('2', 'zeta'), mk('3', 'alpha')]).map((p) => p.tab)).toEqual(['alpha', 'zeta', 'Background'])
  })
  it('a parent loop or cross-tab parent cannot lose agents', () => {
    const [p] = buildTree([mk('a', 'p', 'b'), mk('b', 'p', 'a'), mk('x', 'p', 'y'), mk('y', 'q')])
    expect(ids(p.roots).sort()).toEqual(['a', 'b', 'x'])
  })
})

describe('labels', () => {
  it('projectName: a capital first letter for display only', () => {
    expect(projectName('work')).toBe('Work')
    expect(projectName('my-app')).toBe('My-app')
    expect(projectName('')).toBe('')
  })
  it('shortModel', () => {
    expect(shortModel('claude-opus-4-5-20251101')).toBe('Opus 4.5')
    expect(shortModel('claude-sonnet-5-5')).toBe('Sonnet 5.5')
    expect(shortModel('gpt-x')).toBe('gpt-x')
    expect(shortModel('sonnet')).toBe('Sonnet') // helpers often report only the family
    expect(shortModel(undefined)).toBe('')
  })
  it('age', () => {
    expect([age(4000), age(240000), age(7200000), age(-5)]).toEqual(['4s', '4m', '2h', '0s'])
  })
})

describe('background quiet', () => {
  const st = (status: Agent['status']): Agent => ({ ...mk(status + Math.random()), status })
  const bg = (status: Agent['status']): Agent => ({ ...st(status), tab: 'Background' })
  it('Background agents are not counted', () => expect(statusSummary([st('running'), bg('running'), bg('needs-you')], 0)).toBe('1 running'))
  it('a failed background job is mentioned', () => {
    expect(statusSummary([st('running'), bg('failed')], 0)).toBe('1 running \u00b7 1 background job failed')
    expect(statusSummary([bg('failed'), bg('failed')], 0)).toBe('2 background jobs failed')
  })
  it('only quiet background agents -> All quiet', () => expect(statusSummary([bg('running')], 0)).toBe('All quiet'))
})

describe('statusSummary', () => {
  const st = (status: Agent['status']): Agent => ({ ...mk(status + Math.random()), status })
  it('counts running agents, and takes the Needs you count as given', () =>
    expect(statusSummary([st('running'), st('running'), st('running'), st('needs-you'), st('done')], 3)).toBe('3 running \u00b7 3 need you'))
  it('omits zero parts', () => expect(statusSummary([st('needs-you')], 1)).toBe('1 needs you'))
  it('quiet / empty', () => {
    expect(statusSummary([st('done'), st('idle')], 0)).toBe('All quiet')
    expect(statusSummary([], 0)).toBe('No agents')
  })
})

describe('clock', () => {
  it('formats a running time', () => {
    expect(clock(7_000)).toBe('0:07')
    expect(clock((12 * 60 + 34) * 1000)).toBe('12:34')
    expect(clock((3600 + 2 * 60 + 3) * 1000)).toBe('1:02:03')
    expect(clock((27 * 3600 + 3 * 60 + 4) * 1000)).toBe('27:03:04')
  })
  it('never negative', () => expect(clock(-5000)).toBe('0:00'))
})

describe('working', () => {
  const NOW = 1_000_000
  const a = (o: Partial<Agent> = {}): Agent => ({ ...mk('w'), lastActivity: NOW - 1000, ...o })
  it('running and recently active', () => expect(working(a(), NOW)).toBe(true))
  it('quiet for QUIET_MS -> not working', () => {
    expect(working(a({ lastActivity: NOW - QUIET_MS }), NOW)).toBe(true)
    expect(working(a({ lastActivity: NOW - QUIET_MS - 1 }), NOW)).toBe(false)
  })
  it('idle, needs-you, done, failed and Background are not working', () => {
    for (const status of ['idle', 'needs-you', 'done', 'failed'] as const) expect(working(a({ status }), NOW)).toBe(false)
    expect(working(a({ tab: 'Background' }), NOW)).toBe(false)
  })
})

describe('statusParts', () => {
  const NOW = 10_000_000
  const a = (o: Partial<Agent> = {}): Agent => ({ ...mk('t'), startedAt: NOW - 754_000, lastActivity: NOW - 5000, ...o })
  it('gives the state word and the running time apart', () => {
    expect(statusParts(a(), undefined, NOW)).toEqual(['Working', '12:34'])
    expect(statusParts(a({ status: 'idle' }), undefined, NOW)).toEqual(['Idle', '12:34'])
    expect(statusParts(a({ status: 'needs-you' }), undefined, NOW)).toEqual(['Needs you', '12:34'])
  })
  it('finished agents show a frozen total', () => {
    const d = a({ status: 'done', lastActivity: NOW - 60_000 })
    expect(statusParts(d, undefined, NOW)).toEqual(['Finished', '11:34'])
    expect(statusParts(d, undefined, NOW + 99_000)).toEqual(['Finished', '11:34'])
    expect(statusParts(a({ status: 'failed' }), 3, NOW)).toEqual(['Stopped · exit 3', '12:29'])
  })
  it('unknown start gives the age with the word', () => {
    expect(statusParts(a({ startedAt: undefined }), undefined, NOW)).toEqual(['Working · 5s', ''])
    expect(statusParts(a({ startedAt: undefined, status: 'failed' }), 3, NOW)).toEqual(['Stopped · exit 3', ''])
    expect(statusParts(a({ startedAt: undefined, status: 'needs-you' }), undefined, NOW)).toEqual(['Needs you', ''])
  })
})

describe('statusSummary counts what the sidebar shows', () => {
  it('leaves out a long-quiet watched session', () => {
    const now = 100 * 3_600_000
    const at = (id: string, lastActivity: number): Agent => ({ ...mk(id), kind: 'outside', lastActivity })
    expect(statusSummary([at('old', now - 24 * 3_600_000), at('new', now)], 0, now)).toBe('1 running')
  })
})
