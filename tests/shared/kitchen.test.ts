import { describe, it, expect } from 'vitest'
import { companyOf, cookLooks, familyOf, roleOf } from '../../src/shared/kitchen'
import type { Agent } from '../../src/shared/types'

const a = (o: Partial<Agent>): Agent => ({
  id: 'x',
  kind: 'subagent',
  steerable: false,
  title: '',
  tab: 't',
  status: 'running',
  filePath: '',
  lastActivity: 0,
  ...o
})
describe('kitchen roles', () => {
  it('roles follow the kitchen', () => {
    expect(roleOf(a({ model: 'claude-opus-5-5' }), true)).toBe('chef')
    expect(roleOf(a({ model: 'opus' }), false)).toBe('advisor')
    expect(roleOf(a({ model: 'sonnet' }), false)).toBe('line')
    expect(roleOf(a({ model: 'claude-haiku-5-5' }), false)).toBe('prep')
    expect(roleOf(a({ kind: 'freecook', model: 'claude-sonnet-5' }), false)).toBe('free')
    expect(familyOf(a({}))).toBe('other')
  })
})

describe('company', () => {
  it('reads the model name', () => {
    const names = {
      'claude-opus-5-5': 'claude',
      opus: 'claude',
      sonnet: 'claude',
      haiku: 'claude',
      fable: 'claude',
      'gpt-5': 'openai',
      o3: 'openai',
      'o4-mini': 'openai',
      codex: 'openai',
      'gemini-3.1-flash-lite': 'google',
      'grok-4': 'xai',
      'north-mini-code': 'other'
    }
    for (const [model, company] of Object.entries(names))
      expect(companyOf(a({ model })), model).toBe(company)
  })
  it('with no model yet: Claude, except a free cook', () => {
    for (const kind of ['launched', 'outside', 'subagent'] as const)
      expect(companyOf(a({ kind }))).toBe('claude')
    expect(companyOf(a({ kind: 'freecook' }))).toBe('other')
  })
})

describe('cook looks', () => {
  const lead = a({ id: 's', kind: 'launched', startedAt: 1 })
  const sub = (i: number): Agent =>
    a({ id: `s/agent-${i}`, parentId: 's', startedAt: 10 + i, status: i % 2 ? 'done' : 'running' })
  const crew = (n: number): Agent[] => [lead, ...Array.from({ length: n - 1 }, (_, i) => sub(i))]
  it('keeps every face when later agents join', () => {
    const all = cookLooks(crew(20).reverse())
    for (let n = 1; n < 20; n++)
      for (const [id, face] of cookLooks(crew(n))) expect(all.get(id), id).toBe(face)
  })
  it('keeps given faces through late discovery, a late start time and a departure', () => {
    const late = { ...sub(20), startedAt: undefined }
    const prev = cookLooks([...crew(5), late])
    const early = a({ id: 's/agent-early', parentId: 's', startedAt: 0 })
    const now = [...crew(5).filter((x) => x.id !== 's/agent-1'), { ...late, startedAt: 2 }, early]
    const next = cookLooks(now, prev)
    for (const x of now) if (x !== early) expect(next.get(x.id), x.id).toBe(prev.get(x.id))
    expect(new Set([...next.values()].map((f) => f % 8)).size).toBe(now.length)
  })
  it('shares no shape among eight, then uses the other colours, then repeats', () => {
    const faces = [...cookLooks(crew(17)).values()]
    expect(new Set(faces.slice(0, 8).map((f) => f % 8)).size).toBe(8)
    expect([...faces.slice(0, 16)].sort((x, y) => x - y)).toEqual(
      Array.from({ length: 16 }, (_, i) => i)
    )
    expect(faces[16]).toBeLessThan(8)
  })
})
