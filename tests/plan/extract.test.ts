import { describe, it, expect } from 'vitest'
import { extractPlan } from '../../src/main/plan/extract'
import type { AgentEvent } from '../../src/shared/types'

const WS = 'mcp__notes__work_state_write'
const use = (name: string, input: unknown, i = 0): AgentEvent => ({ kind: 'tool_use', id: `t${i}`, name, input, ts: i })

describe('extractPlan', () => {
  it('work_state_items', () => {
    const p = extractPlan([
      use(WS, { list: 'l1', fields: { task: 'Read config', status: 'done' } }, 1),
      use(WS, { list: 'l1', fields: { task: 'Run app', status: 'doing' } }, 2)
    ])
    expect(p).toEqual({
      list: 'l1',
      steps: [
        { list: 'l1', task: 'Read config', status: 'done', doneAt: 1 },
        { list: 'l1', task: 'Run app', status: 'doing' }
      ]
    })
  })
  it('same_task_updates_in_place', () => {
    const p = extractPlan([
      use(WS, { list: 'l1', fields: { task: 'Read config', status: 'doing' } }, 1),
      use(WS, { list: 'l1', fields: { task: 'Run app', status: 'todo' } }, 2),
      use(WS, { list: 'l1', fields: { task: 'Read config', status: 'dropped' } }, 3)
    ])
    expect(p!.steps.map((s) => [s.task, s.status])).toEqual([['Read config', 'dropped'], ['Run app', 'todo']])
  })
  it('latest_list_wins', () => {
    const p = extractPlan([
      use(WS, { list: 'a', fields: { task: 'A1', status: 'todo' } }, 1),
      use(WS, { list: 'b', fields: { task: 'B1', status: 'todo' } }, 2)
    ])
    expect(p).toEqual({ list: 'b', steps: [{ list: 'b', task: 'B1', status: 'todo' }] })
  })
  it('a done step keeps the time it became done, through rewrites', () => {
    const todos = (ts: number, ...s: string[]) => use('TodoWrite', { todos: s.map((status, i) => ({ content: 'S' + i, status })) }, ts)
    const at = (...e: AgentEvent[]) => extractPlan(e)!.steps.map((s) => s.doneAt)
    expect(at(todos(1, 'completed', 'pending'), todos(2, 'completed', 'completed'))).toEqual([1, 2])
    const twice = (ts: number) => use('TodoWrite', { todos: [{ content: 'A', status: 'completed' }, { content: 'A', status: 'pending' }] }, ts)
    expect(at(twice(1), twice(2))).toEqual([1, undefined])
    expect(at(todos(1, 'completed'), todos(2, 'in_progress'), todos(3, 'completed'))).toEqual([3])
    const ws = (list: string, status: string, ts: number) => use(WS, { list, fields: { task: 'T', status } }, ts)
    expect(at(ws('a', 'done', 1), ws('b', 'todo', 2), ws('a', 'done', 3))).toEqual([1])
  })
  it('reads an events array once, and again when it has grown or another takes its place', () => {
    const events = [use(WS, { list: 'l', fields: { task: 'A', status: 'todo' } }, 1)]
    const first = extractPlan(events)
    expect(extractPlan(events)).toBe(first)
    const next = [...events, use(WS, { list: 'l', fields: { task: 'B', status: 'todo' } }, 2)]
    expect(extractPlan(next)!.steps).toHaveLength(2)
    events.push(next[1])
    expect(extractPlan(events)!.steps).toHaveLength(2)
  })
  it('todowrite_fallback', () => {
    const p = extractPlan([use('TodoWrite', { todos: [{ content: 'X', status: 'in_progress' }] }, 1)])
    expect(p).toEqual({ list: 'todos', steps: [{ list: 'todos', task: 'X', status: 'doing' }] })
  })
  it('state_only_fields_ignored', () => {
    expect(extractPlan([use(WS, { list: 'l1', fields: { status: 'done' } }, 1)])).toBeNull()
    expect(extractPlan([])).toBeNull()
  })
})
