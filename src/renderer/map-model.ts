import type { Agent, AgentEvent } from '../shared/types'
import { familyOf, roleOf, type Family, type Role } from '../shared/kitchen'
import { buildTree, working, type AgentNode } from './tree-model'
import { BACKGROUND } from './grid-layout'

export interface MapNode {
  agent: Agent
  depth: number
  rootId: string
  role: Role
  family: Family
  x: number
  y: number
  working: boolean
  fade: number // 1 live .. 0 finished FADE_MS ago
  question: boolean
}

export const SLOT = 160
export const ROW = 110
const FADE_MS = 10 * 60_000
const QUIET_WATCH_MS = 30 * 60_000

const finished = (a: Agent): boolean => a.status === 'done' || a.status === 'failed'

/** Own visibility: fade 0 = gone. A live launched chef and its cooks stay; a watched chef and its cooks leave when quiet for 30 min (it may never say it stopped). */
export function ownFade(a: Agent, now: number, chef: Agent = a): number {
  if (finished(a)) return Math.max(0, 1 - (now - a.lastActivity) / FADE_MS)
  if (a.status === 'needs-you') return 1 // never hide an open question
  return (chef.kind !== 'launched' || finished(chef)) && now - a.lastActivity > QUIET_WATCH_MS ? 0 : 1
}

export function mapNodes(agents: Agent[], now: number): MapNode[] {
  const out: MapNode[] = []
  let slot = 0
  // Returns the node's x, or undefined when it and all its descendants are gone.
  const place = (n: AgentNode, depth: number, chef: Agent): number | undefined => {
    const fade = ownFade(n.agent, now, chef)
    const at = out.length
    out.push({
      agent: n.agent, depth, rootId: chef.id, role: roleOf(n.agent, depth === 0), family: familyOf(n.agent), x: 0, y: depth * ROW,
      working: working(n.agent, now), fade, question: n.agent.status === 'needs-you'
    })
    const xs = n.children.map((c) => place(c, depth + 1, chef)).filter((x): x is number => x !== undefined)
    if (!xs.length && fade <= 0) {
      out.splice(at, 1)
      return undefined
    }
    if (xs.length) out[at].fade = Math.max(fade, 0.4) // kept for a visible descendant: never invisible above it
    out[at].x = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : slot++ * SLOT
    return out[at].x
  }
  // background jobs are listed in the sidebar only: no table, no node
  for (const p of buildTree(agents.filter((a) => a.tab !== BACKGROUND)))
    for (const r of p.roots) {
      const gap = out.length ? 1 : 0 // an empty slot between sessions
      slot += gap
      if (place(r, 0, r.agent) === undefined) slot -= gap
    }
  return out
}

/** Where the Graph puts a node: depth goes across, leaves go down, a parent sits on a whole row among its children. */
export const cellOf = (n: MapNode): { col: number; row: number } => ({ col: n.depth, row: Math.floor(n.x / SLOT) })

export function messageLinks(events: Map<string, AgentEvent[]>, agents: Map<string, Agent>): { from: string; to: string; ts: number }[] {
  const links = new Map<string, { from: string; to: string; ts: number }>()
  for (const [from, evs] of events) {
    const session = from.split('/')[0]
    for (const e of evs) {
      const t = e.kind === 'tool_use' && e.name === 'SendMessage' ? (e.input as { to?: unknown } | null)?.to : undefined
      if (typeof t !== 'string') continue
      let to: string | undefined = t === 'main' ? session : /^[0-9a-f]+$/i.test(t) ? `${session}/agent-${t}` : undefined
      if (!to || !agents.has(to)) to = [...agents.values()].find((a) => a.id.startsWith(session + '/') && a.title === t)?.id
      if (!to || to === from) continue
      const key = `${from}>${to}`
      const old = links.get(key)
      if (!old || e.ts > old.ts) links.set(key, { from, to, ts: e.ts })
    }
  }
  return [...links.values()]
}
