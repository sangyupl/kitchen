import type { Agent, AgentEvent, Summary } from '../shared/types'
import { QUIET_MS } from './grid-layout'

const one = (s: string): string => s.replace(/\s+/g, ' ').trim()
const SHELLS = ['Bash', 'PowerShell']
const GIT = String.raw`^git(\s+-C\s+\S+)?\s+`
const SHELL_LABELS: [RegExp, string][] = [
  [/^(npx\s+)?(vitest|pytest)\b|^python3?\s+-m\s+pytest\b|^npm\s+(run\s+)?test\b/, 'Running the tests'],
  [new RegExp(GIT + 'commit\\b'), 'Saving a commit'],
  [new RegExp(GIT + 'push\\b'), 'Uploading to GitHub'],
  [/^npm\s+(install|ci)\b|^(python3?\s+-m\s+)?pip3?\s+install\b/, 'Installing packages'],
  [/^(npx\s+)?tsc\b|^npm\s+run\s+(typecheck|build)\b|^(npx\s+)?(electron-)?vite\s+build\b/, 'Building and checking the code']
]
const EDITS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']

/** Plain words for a tool call. slimEvent keeps a file path under `command`, so both spellings are read. */
export function describeTool(name: string, input: unknown): string {
  const o = (input ?? {}) as Record<string, unknown>
  const str = (k: string): string => (typeof o[k] === 'string' ? (o[k] as string) : '')
  if (SHELLS.includes(name)) {
    if (str('description')) return one(str('description'))
    // quoted text is blanked (a quote left open by the 100-character cut too), then each part of a chain is matched by what it runs (its start), first known label wins
    const parts = str('command').replace(/"[^"]*"|'[^']*'|["'][^"']*$/g, '""').split(/&&|\|\||[;|\n]/)
    for (const part of parts) for (const [re, label] of SHELL_LABELS) if (re.test(part.trim())) return label
    return 'Running a command'
  }
  if (name === 'Read' || EDITS.includes(name)) {
    const file = (str('file_path') || str('notebook_path') || str('command')).split(/[\\/]/).pop()
    return name === 'Read' ? (file ? `Reading ${file}` : 'Reading a file') : file ? `Editing ${file}` : 'Editing a file'
  }
  if (name === 'Grep' || name === 'Glob') return 'Searching the code'
  if (name === 'WebSearch') return 'Searching the web'
  if (name === 'WebFetch') return 'Reading a web page'
  if (name === 'Task' || name === 'Agent') return 'Started a helper agent'
  if (name === 'SendMessage') return 'Talking to another agent'
  if (name.startsWith('mcp__')) return `Using ${name.split('__')[1]}`
  return `Using ${name}`
}

/** The owner's current task: a prompt of at least 20 characters replaces it, shorter ones ("yes") do not. */
export function latestTask(prev: string | undefined, text: string): string | undefined {
  const t = one(text)
  return t.length >= 20 ? t.slice(0, 300) : prev
}

/** The newest tool call or assistant reply; results, usage, meta and the owner's own texts say nothing about the agent's work. */
export function lastWork(events: AgentEvent[] | undefined): AgentEvent | undefined {
  for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
    const e = events![i]
    if (e.kind === 'tool_use' || (e.kind === 'text' && e.role === 'assistant')) return e
  }
  return undefined
}

/** The running helpers below a chef, silent no longer than the Bulletin allows them (bulletin/track.ts). */
export function helpersAtWork(chef: Agent, agents: Iterable<Agent>, now: number = Date.now()): number {
  const silent = (chef.kind === 'outside' ? 30 : 10) * 60_000
  const all = [...agents]
  const below = [chef]
  for (const p of below) below.push(...all.filter((a) => a.parentId === p.id && !below.includes(a)))
  return below.slice(1).filter((a) => a.status === 'running' && now - a.lastActivity < silent).length
}

export function stripText(agent: Agent, last: AgentEvent | undefined, prompt: string | undefined, ai: Summary | undefined, now: number = Date.now(), helpers = 0): Summary {
  const doing = ai?.doing || one(agent.kind === 'subagent' ? agent.title : prompt || agent.title)
  const byStatus: Partial<Record<Agent['status'], string>> = {
    'needs-you': 'Waiting for you', idle: agent.fresh ? 'Waiting for your first message' : helpers ? `Waiting for ${helpers} helper${helpers === 1 ? '' : 's'}` : 'Waiting for your next message', done: 'Finished', failed: 'Stopped with an error'
  }
  // outside sessions never leave "running", so a reply nobody follows up means the turn is over
  const reply = last?.kind === 'text' ? (now - agent.lastActivity > QUIET_MS ? 'Finished its turn' : 'Writing a reply') : undefined
  const tool = last?.kind === 'tool_use' ? describeTool(last.name, last.input) : undefined
  return {
    doing,
    now: byStatus[agent.status] || (reply === 'Finished its turn' && reply) || ai?.now || tool || reply || 'Starting',
    next: agent.status === 'done' ? 'Nothing, it is finished' : agent.status === 'failed' ? 'Nothing, it stopped' : ai?.next || 'Not known yet'
  }
}
