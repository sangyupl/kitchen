import type { Agent, PlanStep, PlanUpdate, TaskList, TaskLists, Todo } from '../shared/types'
import { age, projectName } from './tree-model'

export type BoardColumns = { todo: PlanStep[]; doing: PlanStep[]; review: PlanStep[]; done: PlanStep[] }

/** The owner's approval of this step as it stands: given to this conversation, after the step became done, and not lost on the way. */
const approves = (t: Todo, conversation: string | undefined, s: PlanStep): boolean =>
  t.source === 'approval' && (t.conversation ?? t.sessionId) === conversation && t.text === s.task && t.created >= (s.doneAt ?? 0) && t.delivery !== 'not-delivered'

/** Done steps wait in review until the owner approves them; dropped steps are left off. Main decides Approve by this too. */
export function boardColumns(steps: PlanStep[], todos: Todo[], conversation: string | undefined): BoardColumns {
  const out: BoardColumns = { todo: [], doing: [], review: [], done: [] }
  for (const s of steps) {
    if (s.status === 'dropped') continue
    if (s.status !== 'done') out[s.status].push(s)
    else {
      out[todos.some((t) => approves(t, conversation, s)) ? 'done' : 'review'].push(s)
    }
  }
  return out
}

export interface ChefChoice { id: string; tab: string; label: string }
const cut = (t: string): string => (t.length > 40 ? t.slice(0, 39) + '…' : t)

/** The Board's picker: one entry per head chef with a plan, by project. The chef's title is added when a project has several. */
export function boardChoices(plans: PlanUpdate[], titleOf: (lead: string) => string | undefined): ChefChoice[] {
  const seen = new Map<string, number>()
  return [...plans]
    .sort((a, b) => (a.tab < b.tab ? -1 : a.tab > b.tab ? 1 : 0))
    .map(({ lead, tab }) => {
      const several = plans.filter((p) => p.tab === tab).length > 1
      const name = several ? `${projectName(tab)}: ${cut(titleOf(lead) ?? '')}` : projectName(tab)
      const n = (seen.get(name) ?? 0) + 1
      seen.set(name, n)
      return { id: lead, tab, label: n > 1 ? `${name} (${n})` : name }
    })
}

/** The picked chef; once it has left, another of the same project; with nothing picked, the current project's. */
export function pickChef(choices: ChefChoice[], picked: string, shownTab: string | undefined, currentTab: string): string {
  const of = (tab: string | undefined): ChefChoice | undefined => choices.find((c) => c.tab === tab)
  const kept = choices.find((c) => c.id === picked)
  return (kept ?? (picked ? of(shownTab) : undefined) ?? of(currentTab) ?? choices[0])?.id ?? ''
}

// ---- the shared tasks ----
const TASKS = 'tasks:' // before the folder, in the picker's value

/** One entry for each folder's list, after the plans; two folders of one name show where they are. */
export function taskChoices({ lists, error }: TaskLists): { id: string; label: string }[] {
  if (error) return [{ id: TASKS, label: 'Shared tasks' }]
  return lists.map((l) => ({ id: TASKS + l.folder, label: `Shared tasks, ${nameIn(lists, l)}` }))
}
const nameIn = (lists: TaskList[], l: TaskList): string => projectName(l.name) + (lists.filter((x) => x.name.toLowerCase() === l.name.toLowerCase()).length > 1 ? ` (${l.folder})` : '')
/** The lines under Needs you: one for each folder with shared tasks in review; `id` is its entry in the picker. */
export const reviewLines = (lists: TaskList[]): { id: string; text: string }[] =>
  lists.flatMap((l) => {
    const n = inReview([l])
    return n ? [{ id: TASKS + l.folder, text: `${n} shared ${n === 1 ? 'task' : 'tasks'} to look at, ${nameIn(lists, l)}` }] : []
  })
/** The picked list, 'closed' while there is none to be had, undefined = a plan is picked. */
export const pickedTasks = ({ lists, error }: TaskLists, picked: string): TaskList | 'closed' | undefined =>
  !picked.startsWith(TASKS) ? undefined : error ? 'closed' : lists.find((l) => TASKS + l.folder === picked)

/** The number on the Board's tab. */
export const inReview = (lists: TaskList[]): number => lists.reduce((n, l) => n + l.tasks.filter((t) => t.state === 'review').length, 0)

/** A quiet agent keeps its task, so the card says since when nothing was heard of it or its helpers; '' = just now. */
export function lastSign(agents: Agent[], id: string, now: number): string {
  const last = Math.max(0, ...agents.filter((a) => a.id === id || a.parentId === id).map((a) => a.lastActivity))
  return last && now - last >= 10 * 60_000 ? `Last sign of life ${age(now - last).replace(/(\d)([a-z])/, '$1 $2')} ago` : ''
}
