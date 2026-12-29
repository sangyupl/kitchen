import { describe, it, expect } from 'vitest'
import { cellOf, mapNodes, messageLinks } from '../../src/renderer/map-model'
import { sessionGroups } from '../../src/renderer/sidebar-model'
import type { Agent, AgentEvent } from '../../src/shared/types'

const NOW = 10_000_000
const mk = (id: string, o: Partial<Agent> = {}): Agent => ({
  id, kind: 'launched', steerable: true, title: id, tab: 't', status: 'running', filePath: '', lastActivity: NOW, ...o
})

describe('mapNodes', () => {
  it('lays out 45 agents with no two nodes closer than one slot on a row', () => {
    const agents: Agent[] = []
    for (const s of ['s1', 's2', 's3']) {
      agents.push(mk(s))
      for (let i = 0; i < 14; i++) {
        const id = `${s}/agent-${i}`
        // every fifth subagent is nested under the previous one
        agents.push(mk(id, { kind: 'subagent', parentId: i % 5 === 4 ? `${s}/agent-${i - 1}` : s }))
      }
    }
    const nodes = mapNodes(agents, NOW)
    expect(nodes).toHaveLength(45)
    // the Graph puts depth across and leaves down: whole rows, and never two nodes in one cell
    expect(nodes.every((n) => Number.isInteger(cellOf(n).row))).toBe(true)
    expect(new Set(nodes.map((n) => `${cellOf(n).col},${cellOf(n).row}`)).size).toBe(45)
    for (const a of nodes) for (const b of nodes) if (a !== b && a.y === b.y) expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(160)
  })

  it('a finished cook fades, then leaves after 10 min; a quiet watch-only session leaves after 30 min unless a descendant is live', () => {
    const done = (last: number): Agent[] => [mk('s'), mk('s/agent-a', { kind: 'subagent', parentId: 's', status: 'done', lastActivity: last })]
    expect(mapNodes(done(NOW - 5 * 60_000), NOW)[1].fade).toBeCloseTo(0.5)
    expect(mapNodes(done(NOW - 11 * 60_000), NOW)).toHaveLength(1)
    const quiet = (sub: Partial<Agent>): Agent[] => [
      mk('o', { kind: 'outside', lastActivity: NOW - 31 * 60_000 }),
      mk('o/agent-a', { kind: 'subagent', parentId: 'o', lastActivity: NOW - 31 * 60_000, ...sub })
    ]
    expect(mapNodes(quiet({ status: 'done' }), NOW)).toHaveLength(0)
    const kept = mapNodes(quiet({ lastActivity: NOW }), NOW)
    expect(kept.map((n) => n.agent.id)).toEqual(['o', 'o/agent-a'])
    expect(kept[0].fade).toBe(0.4)
  })
})

describe('a long-quiet cook', () => {
  it('leaves with a watched chef, stays with a launched one', () => {
    const old = NOW - 31 * 60_000
    const pair = (kind: Agent['kind']): Agent[] => [mk('s', { kind }), mk('s/agent-a', { kind: 'subagent', parentId: 's', lastActivity: old })]
    expect(mapNodes(pair('outside'), NOW).map((n) => n.agent.id)).toEqual(['s'])
    expect(sessionGroups(pair('outside'), NOW)[0].agents.map((a) => a.id)).toEqual(['s'])
    expect(mapNodes(pair('launched'), NOW)).toHaveLength(2)
    expect(sessionGroups(pair('launched'), NOW)[0].agents).toHaveLength(2)
  })
})

describe('who never fades', () => {
  const old = NOW - 31 * 60_000
  const cook = (o: Partial<Agent>): Agent => mk('s/agent-a', { kind: 'subagent', parentId: 's', lastActivity: old, ...o })
  it('a cook that came back under an ended chef still fades when quiet', () => {
    expect(mapNodes([mk('s', { status: 'done', lastActivity: old }), cook({})], NOW)).toHaveLength(0)
  })
  it('an agent that needs the owner stays', () => {
    const agents = [mk('s', { kind: 'outside', status: 'needs-you', lastActivity: old })]
    expect(mapNodes(agents, NOW)).toHaveLength(1)
    expect(sessionGroups(agents, NOW)).toHaveLength(1)
  })
})

describe('messageLinks', () => {
  it('resolves main, hex ids and titles; skips unknown targets and departed agents', () => {
    const agents = new Map([
      mk('s'), mk('s/agent-ab12', { parentId: 's', kind: 'subagent' }), mk('s/agent-x', { parentId: 's', kind: 'subagent', title: 'reviewer' })
    ].map((a) => [a.id, a]))
    const send = (to: string, ts: number): AgentEvent => ({ kind: 'tool_use', id: String(ts), name: 'SendMessage', input: { to }, ts })
    const events = new Map<string, AgentEvent[]>([
      ['s/agent-x', [send('main', 1), send('main', 5), send('ab12', 2), send('nobody', 3), send('ffff', 4)]],
      ['s', [send('reviewer', 6)]]
    ])
    expect(messageLinks(events, agents)).toEqual([
      { from: 's/agent-x', to: 's', ts: 5 },
      { from: 's/agent-x', to: 's/agent-ab12', ts: 2 },
      { from: 's', to: 's/agent-x', ts: 6 }
    ])
  })
})

describe('background jobs', () => {
  it('get no node: no table in the kitchen, nothing in the Graph', () => {
    const bg = (id: string, o: Partial<Agent> = {}): Agent => mk(id, { kind: 'outside', tab: 'Background', ...o })
    const jobs = [bg('a'), bg('b', { status: 'failed' }), bg('c'), bg('c/agent-1', { kind: 'subagent', parentId: 'c' })]
    expect(mapNodes(jobs, NOW)).toEqual([])
    expect(mapNodes([...jobs, mk('s')], NOW).map((n) => n.agent.id)).toEqual(['s'])
    expect(sessionGroups(jobs, NOW).map((g) => g.id)).toEqual(['a', 'c']) // the sidebar keeps them
  })
})
