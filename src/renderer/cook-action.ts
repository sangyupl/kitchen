import type { Agent, AgentEvent } from '../shared/types'
import { lastWork } from './summary-model'

export type Action = 'chop' | 'stove' | 'read' | 'web' | 'call' | 'stir' | 'wait' | 'idle' | 'leave'

export const ACTION_LABEL: Record<Action, string> = {
  chop: 'Editing files',
  stove: 'Running a command',
  read: 'Reading files',
  web: 'Using the web',
  call: 'Talking to another agent',
  stir: 'Working',
  wait: 'Waiting for you',
  idle: 'Resting',
  leave: 'Leaving'
}

const TOOLS: [Action, string[]][] = [
  ['read', ['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']],
  ['chop', ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']],
  ['stove', ['Bash', 'PowerShell', 'BashOutput']],
  ['web', ['WebSearch', 'WebFetch']],
  ['call', ['Agent', 'Task', 'SendMessage']]
]

export function actionOf(agent: Agent, lastToolName: string | undefined, working: boolean): Action {
  if (agent.status === 'needs-you') return 'wait'
  if (agent.status === 'done' || agent.status === 'failed') return 'leave'
  if (!working) return 'idle'
  const t = lastToolName ?? ''
  if (t.startsWith('mcp__') && /chrome|browser|fetch/i.test(t)) return 'web'
  return TOOLS.find(([, names]) => names.includes(t))?.[0] ?? 'stir'
}

/** The newest tool call, or undefined when the agent has written text since. */
export function lastToolName(events: AgentEvent[] | undefined): string | undefined {
  const e = lastWork(events)
  return e?.kind === 'tool_use' ? e.name : undefined
}
