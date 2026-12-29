import type { AgentEvent, PlanStep } from '../../shared/types'

type Status = PlanStep['status']
const STATUSES: Status[] = ['todo', 'doing', 'done', 'dropped']
const TODO_MAP: Record<string, Status> = { pending: 'todo', in_progress: 'doing', completed: 'done' }

const asObj = (v: unknown): Record<string, any> | null => {
  if (typeof v === 'string') {
    try { v = JSON.parse(v) } catch { return null }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null
}

type Plan = { list: string; steps: PlanStep[] } | null
// plans are looked at every few seconds: each events array is read once. The length guards one that grew in place.
const read = new WeakMap<AgentEvent[], { length: number; plan: Plan }>()

export function extractPlan(events: AgentEvent[]): Plan {
  let hit = read.get(events)
  if (hit?.length !== events.length) read.set(events, (hit = { length: events.length, plan: parse(events) }))
  return hit.plan
}

/** Latest plan from a session's events: work_state_write items, or TodoWrite as fallback. Null if none. */
function parse(events: AgentEvent[]): Plan {
  let list: string | null = null
  let steps: PlanStep[] = []
  const doneAt = new Map<string, number>() // list + task -> when it became done; outlives list switches and rewrites
  const key = (s: { list: string; task: string }): string => `${s.list}\n${s.task}`
  const note = (s: PlanStep, ts: number): void => {
    if (s.status !== 'done') doneAt.delete(key(s))
    else if (!doneAt.has(key(s))) doneAt.set(key(s), ts)
  }
  for (const e of events) {
    if (e.kind !== 'tool_use') continue
    const input = asObj(e.input)
    if (!input) continue
    if (e.name.endsWith('work_state_write')) {
      const f = asObj(input.fields)
      if (typeof input.list !== 'string' || !f || typeof f.task !== 'string' || !f.task) continue
      if (!STATUSES.includes(f.status)) continue
      if (list !== input.list) { list = input.list; steps = [] }
      const found = steps.find((s) => s.task === f.task)
      if (found) found.status = f.status
      else steps.push({ list, task: f.task, status: f.status })
      note({ list, task: f.task, status: f.status }, e.ts)
    } else if (e.name === 'TodoWrite' && Array.isArray(input.todos)) {
      list = 'todos'
      steps = input.todos
        .filter((t: any) => t && typeof t.content === 'string' && TODO_MAP[t.status])
        .map((t: any) => ({ list: 'todos', task: t.content, status: TODO_MAP[t.status] }))
      // the same words twice, one done and one not: the done one keeps its time
      for (const s of steps) if (s.status === 'done' || !steps.some((d) => d.task === s.task && d.status === 'done')) note(s, e.ts)
    }
  }
  return list === null ? null : { list, steps: steps.map((s) => (s.status === 'done' ? { ...s, doneAt: doneAt.get(key(s)) } : s)) }
}
