import type { Agent, PlanUpdate, Todo } from '../shared/types'
import { boardColumns } from './board-model'
import { ownFade } from './map-model'
import { buildTree, type AgentNode } from './tree-model'

const finished = (a: Agent): boolean => a.status === 'done' || a.status === 'failed'

export interface SessionGroup {
  id: string // the head chef's
  tab: string
  agents: Agent[] // head chef first, then live helpers
}
/** One group per session, projects alphabetical. Finished agents and long-quiet watch-only sessions leave; a head chef stays while a helper works. */
export function sessionGroups(agents: Agent[], now = Date.now()): SessionGroup[] {
  const below = (n: AgentNode, chef: Agent): Agent[] =>
    n.children.flatMap((c) => [...(finished(c.agent) || ownFade(c.agent, now, chef) <= 0 ? [] : [c.agent]), ...below(c, chef)])
  return buildTree(agents).flatMap((p) =>
    p.roots.flatMap((r) => {
      const helpers = below(r, r.agent)
      const gone = finished(r.agent) || ownFade(r.agent, now) <= 0
      return gone && !helpers.length ? [] : [{ id: r.agent.id, tab: p.tab, agents: [r.agent, ...helpers] }]
    })
  )
}

export interface Need {
  id: string // the session's, so a card stays the same one when its agent is found
  agent?: Agent // missing: a session Kitchen has not found
  waiting: boolean
  question?: string // unknown when it only rang the bell
  approval?: { task: string; more: number } // the first step in review, and how many wait behind it
}
// main writes this when a hook gave no message: it says nothing, the card's own sentence is better
const reason = (text: string | undefined): string | undefined => (text === 'needs you' ? undefined : text)

/** Every session the owner has to answer, once: waiting ones first, then launched leads with a step to approve. */
export function needsYou(agents: Agent[], todos: Todo[], plans: PlanUpdate[], now = Date.now()): Need[] {
  const out: Need[] = []
  const asks = new Map(todos.filter((t) => (t.source === 'question' || t.source === 'permission') && !t.done).map((t) => [t.sessionId ?? t.id, t])) // the newest per session
  for (const agent of agents) {
    const ask = asks.get(agent.id)
    asks.delete(agent.id) // what is left at the end belongs to sessions Kitchen has not found
    if (finished(agent)) continue
    const waiting = !!ask || (agent.status === 'needs-you' && ownFade(agent, now) > 0)
    const plan = agent.kind === 'launched' ? plans.find((p) => p.lead === agent.id) : undefined // same rule as the Board
    const review = plan?.plan ? boardColumns(plan.plan.steps, todos, plan.session).review : []
    if (!waiting && !review.length) continue
    out.push({
      id: agent.id,
      agent,
      waiting,
      question: reason(ask?.text),
      ...(plan && review.length ? { approval: { task: review[0].task, more: review.length - 1 } } : {})
    })
  }
  for (const [id, t] of asks) out.push({ id, waiting: true, question: reason(t.text) })
  return [...out.filter((n) => n.waiting), ...out.filter((n) => !n.waiting)]
}

/** Claude's to-dos: open ones, plus ticked ones whose delivery is still waiting or failed (they vanish once delivered); and an approval that is not typed yet. */
export const listedTodos = (todos: Todo[]): Todo[] => todos.filter((t) => (t.source === 'approval' && t.delivery === 'queued') || (t.source === 'claude' && (!t.done || t.delivery === 'queued' || t.delivery === 'not-delivered')))

const DELIVERY = { queued: 'waiting for agent…', delivered: 'sent', 'not-delivered': 'Not delivered' } as const

/** Why a text for a chef that is free does not go: Kitchen judges it from the keys, so it says "may". */
export const DRAFT = 'You may have unsent text or an open menu in its terminal. Finish it, or press Ctrl+C and then Backspace there. If this stays, send a message there.'
export const HELD = 'It waits for your first message in its terminal.'

/** The quiet second line under a to-do; '' = none. */
export const todoSubline = (t: Todo, hasDraft: boolean): string => (t.draft || t.held ? `${t.source === 'approval' ? 'Approved, not sent yet' : 'Not sent yet'}. ${t.held ? HELD : DRAFT}` : t.source === 'approval' ? 'Approved. It goes when its chef stops' : t.delivery ? DELIVERY[t.delivery] : hasDraft ? 'Note added' : '')
