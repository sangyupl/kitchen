import type { Agent } from '../shared/types'
import { BACKGROUND, QUIET_MS } from './grid-layout'
import { sessionGroups } from './sidebar-model'

export interface AgentNode {
  agent: Agent
  children: AgentNode[]
}
export interface ProjectNode {
  tab: string
  count: number
  roots: AgentNode[]
}

// Projects alphabetical, Background last. Agents keep input order (the renderer's first-seen order):
// Agent has no start time. A child whose parent is unknown (or in another tab, or in a cycle) sits under the project root.
export function buildTree(agents: Agent[]): ProjectNode[] {
  const nodes = new Map<string, AgentNode>(agents.map((a) => [a.id, { agent: a, children: [] }]))
  const projects = new Map<string, ProjectNode>()
  const project = (tab: string): ProjectNode => {
    let p = projects.get(tab)
    if (!p) projects.set(tab, (p = { tab, count: 0, roots: [] }))
    return p
  }
  const loops = (a: Agent): boolean => {
    const seen = new Set([a.id])
    for (let p = a.parentId ? nodes.get(a.parentId) : undefined; p; p = p.agent.parentId ? nodes.get(p.agent.parentId) : undefined) {
      if (seen.has(p.agent.id)) return true
      seen.add(p.agent.id)
    }
    return false
  }
  for (const a of agents) {
    const p = project(a.tab)
    p.count++
    const parent = a.parentId ? nodes.get(a.parentId) : undefined
    const node = nodes.get(a.id)!
    if (parent && parent !== node && parent.agent.tab === a.tab && !loops(a)) parent.children.push(node)
    else p.roots.push(node)
  }
  return [...projects.values()].sort(
    (x, y) => Number(x.tab === BACKGROUND) - Number(y.tab === BACKGROUND) || (x.tab < y.tab ? -1 : x.tab > y.tab ? 1 : 0)
  )
}

/** 'claude-opus-4-5-20251101' -> 'Opus 4.5', 'sonnet' -> 'Sonnet'; anything unrecognised is shown as given. */
export function shortModel(m?: string): string {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(m ?? '')
  if (/^[a-z]+$/.test(m ?? '')) return m![0].toUpperCase() + m!.slice(1)
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? '.' + x[3] : ''}` : (m ?? '')
}

/** A project's name as shown: capital first letter. The key itself stays as it is. */
export const projectName = (tab: string): string => tab.slice(0, 1).toUpperCase() + tab.slice(1)

/** 4m, 2h, 3d; seconds under a minute. */
export function age(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`
}

/** A running time: 0:07, 12:34, 1:02:03, 27:03:04. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const t = (n: number): string => String(n).padStart(2, '0')
  return s < 3600 ? `${Math.floor(s / 60)}:${t(s % 60)}` : `${Math.floor(s / 3600)}:${t(Math.floor(s / 60) % 60)}:${t(s % 60)}`
}

/** The pane's dot pulses: running, not Background, and active within QUIET_MS. */
export const working = (a: Agent, now: number): boolean => a.status === 'running' && a.tab !== BACKGROUND && now - a.lastActivity <= QUIET_MS

/** The one set of state words: sidebar, Graph and panel header. */
export const STATUS_WORD: Record<Agent['status'], string> = { running: 'Working', 'needs-you': 'Needs you', idle: 'Idle', done: 'Finished', failed: 'Stopped' }

/** A pane header's status as [word, time]; time is '' when the start is unknown. Finished agents show their total, frozen at the last activity. */
export function statusParts(a: Agent, exitCode: number | undefined, now: number): [string, string] {
  const dead = a.status === 'done' || a.status === 'failed'
  const time = a.startedAt === undefined ? '' : clock((dead ? a.lastActivity : now) - a.startedAt)
  const word = STATUS_WORD[a.status]
  if (a.status === 'needs-you') return [word, time]
  if (a.status === 'failed' && exitCode !== undefined) return [`${word} · exit ${exitCode}`, time]
  return [a.startedAt === undefined ? `${word} · ${age(now - a.lastActivity)}` : word, time]
}

/** Status bar text (`need` = the count shown at Needs you): "3 running · 1 needs you". Only agents the sidebar shows count as running; Background ones only show when failed. */
export function statusSummary(all: Agent[], need: number, now = Date.now()): string {
  const agents = sessionGroups(all, now).flatMap((g) => g.agents).filter((a) => a.tab !== BACKGROUND) // background jobs stay quiet unless one failed
  const bgFailed = all.filter((a) => a.tab === BACKGROUND && a.status === 'failed').length
  const running = agents.filter((a) => a.status === 'running').length
  const parts: string[] = []
  if (running) parts.push(`${running} running`)
  if (need) parts.push(`${need} ${need === 1 ? 'needs' : 'need'} you`)
  if (bgFailed) parts.push(`${bgFailed} background ${bgFailed === 1 ? 'job' : 'jobs'} failed`)
  return parts.join(' · ') || (all.length ? 'All quiet' : 'No agents')
}
