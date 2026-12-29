import type { Agent } from '../shared/types'

export const BACKGROUND = 'Background'
export const QUIET_MS = 120_000

const finished = (a: Agent): boolean => a.status === 'done' || a.status === 'failed'

// "Stop this agent?" ends when the agent finishes or starts needing the owner (seen = its status when last looked at).
export const askSurvives = (seen: Agent['status'], a: Agent): boolean => !finished(a) && (a.status !== 'needs-you' || seen === 'needs-you')
