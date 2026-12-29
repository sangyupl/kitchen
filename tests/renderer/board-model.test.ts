import { describe, it, expect } from 'vitest'
import { statusSummary } from '../../src/renderer/tree-model'
import { boardChoices, boardColumns, inReview, lastSign, pickChef, pickedTasks, reviewLines, taskChoices } from '../../src/renderer/board-model'
import type { Agent, PlanStep, PlanUpdate, SharedTask, TaskList, Todo } from '../../src/shared/types'

const st = (task: string, status: PlanStep['status']): PlanStep => ({ list: 'L', task, status })
const ap = (task: string, o: Partial<Todo> = {}): Todo => ({ id: task, text: task, sessionId: 'lead', created: 1, source: 'approval', ...o })

describe('boardColumns', () => {
  it('done steps sit in review until approved; a not-delivered approval keeps them there; dropped steps are left off', () => {
    const steps = [st('a', 'todo'), st('b', 'doing'), st('c', 'done'), st('d', 'done'), st('e', 'done'), st('f', 'dropped')]
    const c = boardColumns(steps, [ap('c', { delivery: 'delivered' }), ap('d', { delivery: 'not-delivered' }), ap('e', { sessionId: 'other' })], 'lead')
    expect(c.todo.map((s) => s.task)).toEqual(['a'])
    expect(c.doing.map((s) => s.task)).toEqual(['b'])
    expect(c.done.map((s) => s.task)).toEqual(['c'])
    expect(c.review.map((s) => s.task)).toEqual(['d', 'e'])
  })
})

describe('approvals', () => {
  it('count for the step as it was done when they were given', () => {
    const step = { ...st('a', 'done'), doneAt: 5 }
    expect(boardColumns([step], [ap('a', { created: 4 })], 'lead').review).toHaveLength(1)
    expect(boardColumns([step], [ap('a', { created: 5 })], 'lead').done).toHaveLength(1)
    expect(boardColumns([step], [ap('a', { created: 5, sessionId: 'pane', conversation: 'lead' })], 'lead').done).toHaveLength(1)
  })
})

describe('the Board picker', () => {
  const up = (lead: string, tab: string): PlanUpdate => ({ lead, session: lead, tab, plan: { list: 'L', steps: [st('a', 'todo')] } })
  const titles: Record<string, string> = { a: 'Fix the login page', b: 'Fix the login page', w: 'x'.repeat(60) }
  const list = (...u: PlanUpdate[]) => boardChoices(u, (id) => titles[id])

  it('the project name for one chef; project and cut title when there are more', () => {
    expect(list(up('w', 'web'), up('a', 'home'))).toEqual([{ id: 'a', tab: 'home', label: 'Home' }, { id: 'w', tab: 'web', label: 'Web' }])
    expect(list(up('a', 'home'), up('b', 'home')).map((c) => [c.id, c.label])).toEqual([['a', 'Home: Fix the login page'], ['b', 'Home: Fix the login page (2)']])
    expect(list(up('a', 'home'), up('w', 'home'))[1].label).toBe(`Home: ${'x'.repeat(39)}…`)
  })
  it('keeps the picked chef; when it leaves, one of the same project, then the current one', () => {
    const all = list(up('a', 'home'), up('b', 'home'), up('w', 'web'))
    expect(pickChef(all, 'b', 'home', 'web')).toBe('b')
    expect(pickChef(all, 'gone', 'home', 'web')).toBe('a')
    expect(pickChef(all, '', 'home', 'web')).toBe('w') // nothing picked: the board follows the current project
    expect(pickChef(all, 'gone', undefined, 'web')).toBe('w')
    expect(pickChef(all, '', undefined, 'none')).toBe('a')
    expect(pickChef([], 'a', 'home', 'web')).toBe('')
  })
})

describe('the shared tasks', () => {
  const list = (folder: string, name: string, ...states: SharedTask['state'][]): TaskList => ({ folder, name, tasks: states.map((state, n) => ({ n, text: '', state, changed: 1 })) })
  const lists = [list('C:\\a\\site', 'site', 'review', 'todo'), list('C:\\b\\Site', 'Site', 'done'), list('C:\\menu', 'menu', 'review', 'doing')]
  it('one entry for each folder, told apart; while the file is closed one that says so', () => {
    expect(taskChoices({ lists }).map((c) => c.label)).toEqual(['Shared tasks, Site (C:\\a\\site)', 'Shared tasks, Site (C:\\b\\Site)', 'Shared tasks, Menu'])
    expect(pickedTasks({ lists }, taskChoices({ lists })[2].id)).toBe(lists[2])
    expect(pickedTasks({ lists }, 'a-chef')).toBeUndefined()
    const closed = { lists: [], error: 'x' }
    expect(pickedTasks(closed, taskChoices(closed)[0].id)).toBe('closed')
    expect(pickedTasks(closed, 'a-chef')).toBeUndefined() // the plans still work
  })
  it('counts what is in review', () => expect(inReview(lists)).toBe(2))
  it('gives Needs you one line for each project with something in review, so it is not all quiet', () => {
    const two = [lists[1], lists[2], list('C:\\web', 'web', 'review', 'review', 'done')]
    expect(reviewLines(two).map((r) => r.text)).toEqual(['1 shared task to look at, Menu', '2 shared tasks to look at, Web'])
    expect(reviewLines(lists)[0].text).toBe('1 shared task to look at, Site (C:\\a\\site)')
    expect(pickedTasks({ lists: two }, reviewLines(two)[0].id)).toBe(lists[2]) // the button opens that list
    expect(reviewLines([lists[1]])).toEqual([])
    const idle = [{ id: 'A', tab: 'web', status: 'idle', kind: 'launched', lastActivity: 1 } as Agent]
    expect(statusSummary(idle, reviewLines(two).length, 2)).toBe('2 need you')
  })
  it('says since when an agent and its helpers are quiet', () => {
    const at = (id: string, lastActivity: number, parentId?: string): Agent => ({ id, lastActivity, parentId }) as Agent
    const now = 10 * 3600_000
    expect(lastSign([at('A', now - 2 * 3600_000)], 'A', now)).toBe('Last sign of life 2 h ago')
    expect(lastSign([at('A', now - 2 * 3600_000), at('h', now - 1000, 'A')], 'A', now)).toBe('')
  })
})
