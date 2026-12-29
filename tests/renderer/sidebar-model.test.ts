import { describe, it, expect } from 'vitest'
import { listedTodos, needsYou, sessionGroups, todoSubline } from '../../src/renderer/sidebar-model'
import type { Agent, PlanUpdate, Todo } from '../../src/shared/types'

const NOW = 100_000_000
const todo = (o: Partial<Todo> = {}): Todo => ({ id: 't', text: 'x', created: 0, source: 'claude', ...o })
const ag = (id: string, o: Partial<Agent> = {}): Agent => ({
  id, kind: 'launched', steerable: true, title: id, tab: 'web', status: 'running', filePath: '', lastActivity: NOW, ...o
})
const sub = (id: string, parentId: string, o: Partial<Agent> = {}): Agent => ag(id, { kind: 'subagent', parentId, ...o })
const plan = (lead: string, ...done: string[]): PlanUpdate => ({
  tab: 'web', lead, session: lead, plan: { list: 'l', steps: [...done.map((task) => ({ list: 'l', task, status: 'done' as const })), { list: 'l', task: 'open', status: 'doing' }] }
})

describe('needs you', () => {
  it('lists every waiting agent once, with its newest question, else no text', () => {
    const asks = [
      todo({ id: 'p1', source: 'question', sessionId: 'a', text: 'Old?' }),
      todo({ id: 'p2', source: 'permission', sessionId: 'a', text: 'Use Bash?' })
    ]
    const n = needsYou([ag('a', { status: 'needs-you' }), ag('b', { status: 'needs-you', kind: 'outside' }), ag('c')], asks, [], NOW)
    expect(n.map((x) => [x.id, x.waiting, x.question])).toEqual([['a', true, 'Use Bash?'], ['b', true, undefined]])
  })
  it('the stand-in "needs you" for a hook with no message is not a reason', () => {
    const ask = todo({ source: 'permission', sessionId: 'a', text: 'needs you' })
    expect(needsYou([ag('a')], [ask], [], NOW)[0]).toMatchObject({ waiting: true, question: undefined })
  })
  it('answered questions, and finished agents that ask nothing, are left out', () => {
    expect(needsYou([ag('a'), ag('z', { status: 'failed' })], [todo({ source: 'permission', sessionId: 'a', done: true })], [], NOW)).toEqual([])
  })
  it('a question from a session Kitchen has not found still shows, and becomes that agent\'s one card when it is found', () => {
    const asks = [todo({ source: 'permission', sessionId: 'z', text: 'Use Bash?' })]
    const lost = { id: 'z', waiting: true, question: 'Use Bash?' }
    expect(needsYou([ag('a')], asks, [], NOW)).toEqual([lost])
    expect(needsYou([ag('z', { status: 'done' })], asks, [], NOW)).toEqual([]) // known and finished: nothing left to answer
    const z = ag('z', { status: 'needs-you' })
    expect(needsYou([z], asks, [], NOW)).toEqual([{ ...lost, agent: z }])
  })
  it('a finished step of a launched lead waits for approval, until it is approved', () => {
    const lead = ag('a')
    expect(needsYou([lead], [], [plan('a', 'Header', 'Footer')], NOW)).toEqual([
      { id: 'a', agent: lead, waiting: false, question: undefined, approval: { task: 'Header', more: 1 } }
    ])
    const ok = (task: string): Todo => todo({ id: task, source: 'approval', sessionId: 'a', text: task, done: true, delivery: 'queued' })
    expect(needsYou([lead], [ok('Header')], [plan('a', 'Header', 'Footer')], NOW)[0].approval).toEqual({ task: 'Footer', more: 0 })
    expect(needsYou([lead], [ok('Header'), ok('Footer')], [plan('a', 'Header', 'Footer')], NOW)).toEqual([])
  })
  it('two chefs of one project with the same step: a card each, and approving one leaves the other', () => {
    const chefs = [ag('a'), ag('b')]
    const plans = [plan('a', 'Header'), plan('b', 'Header')]
    expect(needsYou(chefs, [], plans, NOW).map((n) => n.id)).toEqual(['a', 'b'])
    const okA = todo({ source: 'approval', sessionId: 'a', text: 'Header', done: true, delivery: 'queued' })
    expect(needsYou(chefs, [okA], plans, NOW).map((n) => n.id)).toEqual(['b'])
  })
  it('no approval for agents Kitchen did not launch, or that have ended', () => {
    expect(needsYou([ag('a', { kind: 'outside' })], [], [plan('a', 'Header')], NOW)).toEqual([])
    expect(needsYou([ag('a', { status: 'done' })], [], [plan('a', 'Header')], NOW)).toEqual([])
  })
  it('an agent with a question and an approval is still one entry', () => {
    const n = needsYou([ag('a', { status: 'needs-you' })], [], [plan('a', 'Header')], NOW)
    expect(n).toHaveLength(1)
    expect(n[0]).toMatchObject({ waiting: true, approval: { task: 'Header' } })
  })
})

describe('your to-dos', () => {
  it('holds only what Claude asked for, so nothing in Needs you is repeated', () => {
    const all = (['claude', 'question', 'permission', 'approval'] as const).map((source) => todo({ id: source, source }))
    expect(listedTodos(all).map((t) => t.id)).toEqual(['claude'])
  })
  it('a ticked to-do stays listed while delivery is pending or failed', () => {
    const d = (delivery?: Todo['delivery']): Todo => todo({ done: true, delivery })
    expect(listedTodos([d('queued'), d('not-delivered'), d('delivered'), d()]).length).toBe(2)
  })
  it('second line: delivery, or a note that is waiting for the tick', () => {
    expect(todoSubline(todo(), false)).toBe('')
    expect(todoSubline(todo(), true)).toBe('Note added')
    expect(todoSubline(todo({ done: true, delivery: 'queued' }), true)).toBe('waiting for agent…')
    expect(todoSubline(todo({ done: true, delivery: 'queued', draft: true }), false)).toMatch(/^Not sent yet\. You may have unsent text/)
    expect(todoSubline(todo({ done: true, delivery: 'queued', held: true }), false)).toBe('Not sent yet. It waits for your first message in its terminal.')
  })
  it('an approval stands there until it is typed', () => {
    const at = (delivery: Todo['delivery']): Todo => todo({ source: 'approval', done: true, delivery })
    expect(listedTodos([at('queued'), at('delivered'), at('not-delivered')])).toHaveLength(1)
    expect(todoSubline(at('queued'), false)).toBe('Approved. It goes when its chef stops')
  })
})

describe('session groups', () => {
  const ids = (agents: Agent[]): string[][] => sessionGroups(agents, NOW).map((g) => g.agents.map((a) => a.id))
  it('one group per session, head chef first, then live helpers at any depth', () => {
    expect(ids([sub('a/2', 'a/1'), sub('a/1', 'a'), ag('a'), ag('b'), sub('b/1', 'b', { status: 'done' })])).toEqual([['a', 'a/1', 'a/2'], ['b']])
  })
  it('finished and long-quiet watch-only sessions leave, unless a helper is still working', () => {
    const old = { kind: 'outside' as const, lastActivity: NOW - 31 * 60_000 }
    expect(ids([ag('a', { status: 'done' }), ag('b', old), ag('c', { status: 'done' }), sub('c/1', 'c')])).toEqual([['c', 'c/1']])
  })
  it('Background comes last', () => {
    expect(sessionGroups([ag('a', { tab: 'Background' }), ag('b', { tab: 'Zoo' })], NOW).map((g) => g.tab)).toEqual(['Zoo', 'Background'])
  })
})
