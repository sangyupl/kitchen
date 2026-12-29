import type { Agent, AgentEvent, PlanUpdate, Todo } from '../../shared/types'
import { BACKGROUND } from '../../renderer/grid-layout'
import { sessionGroups } from '../../renderer/sidebar-model'
import { boardColumns } from '../../renderer/board-model'
import { extractPlan } from './extract'

const ended = (a: Agent): boolean => a.status === 'done' || a.status === 'failed'

/**
 * A plan for each head chef the sidebar shows; in a project with none shown, that of its most recent chef with one.
 * Plans are kept by conversation, and a chef's is that of the one it holds now.
 */
export function chefPlans(agents: Agent[], planEvents: Map<string, AgentEvent[]>, conversation: (id: string) => string, now = Date.now()): PlanUpdate[] {
  const shown = new Set(sessionGroups(agents, now).map((g) => g.id))
  const chefs = agents.filter((a) => (a.kind === 'launched' || a.kind === 'outside') && a.tab !== BACKGROUND)
  const planOf = (a: Agent): PlanUpdate[] => {
    const session = conversation(a.id)
    const plan = extractPlan(planEvents.get(session) ?? [])
    return plan?.steps.length ? [{ lead: a.id, session, tab: a.tab, plan }] : []
  }
  return [...new Set(chefs.map((a) => a.tab))].flatMap((tab) => {
    const mine = chefs.filter((a) => a.tab === tab)
    const live = mine.filter((a) => shown.has(a.id))
    if (live.length) return live.flatMap(planOf)
    return mine.sort((a, b) => b.lastActivity - a.lastActivity).flatMap(planOf).slice(0, 1)
  })
}

/** Where an agent's plan writes are kept: a helper's events carry its chef's session, so it goes by its own id. */
export const planKey = (id: string, session: string): string => (id.includes('/') ? id : session)

/** What to send: new or changed plans, and an empty one for each chef that is gone (the page never drops one itself). */
export function changedPlans(sent: Map<string, string>, plans: PlanUpdate[]): PlanUpdate[] {
  const out = plans.filter((u) => {
    const key = JSON.stringify(u)
    if (sent.get(u.lead) === key) return false
    sent.set(u.lead, key)
    return true
  })
  const here = new Set(plans.map((u) => u.lead))
  for (const lead of [...sent.keys()])
    if (!here.has(lead)) (sent.delete(lead), out.push({ lead, session: '', tab: '', plan: null }))
  return out
}

/** Approve is the owner's word to one chef: it has to be running, started here, and have that step waiting in review. */
export function canApprove(chef: Agent | undefined, conversation: string, events: AgentEvent[] | undefined, task: string, todos: Todo[]): boolean {
  if (chef?.kind !== 'launched' || ended(chef)) return false
  return boardColumns(extractPlan(events ?? [])?.steps ?? [], todos, conversation).review.some((s) => s.task === task)
}

/** Asked again just before it is typed: the pane still holds that conversation, and the step is still the done one that was approved. */
export function approvalStands(t: Todo, conversation: string, events: AgentEvent[] | undefined): boolean {
  return t.conversation === conversation && boardColumns(extractPlan(events ?? [])?.steps ?? [], [t], conversation).done.some((s) => s.task === t.text)
}
