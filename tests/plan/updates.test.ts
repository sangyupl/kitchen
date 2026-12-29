import { describe, it, expect } from 'vitest'
import { approvalStands, canApprove, changedPlans, chefPlans, planKey } from '../../src/main/plan/updates'
import type { Agent, AgentEvent, Todo } from '../../src/shared/types'

const NOW = 100_000_000
const HOUR = 3_600_000
const ag = (id: string, o: Partial<Agent> = {}): Agent => ({
  id, kind: 'launched', steerable: true, title: id, tab: 'home', status: 'running', filePath: '', lastActivity: NOW, ...o
})
const write = (task: string, status = 'done', ts = 1): AgentEvent[] => [{ kind: 'tool_use', id: task + ts, name: 'x__work_state_write', input: { list: 'l', fields: { task, status } }, ts }]
const events = (...ids: string[]): Map<string, AgentEvent[]> => new Map(ids.map((id) => [id, write('Ship it')]))
const same = (id: string): string => id
const plans = (agents: Agent[], ev: Map<string, AgentEvent[]>, conversation = same) => chefPlans(agents, ev, conversation, NOW)
const leads = (agents: Agent[], ev = events(...agents.map((a) => a.id))): string[] => plans(agents, ev).map((u) => u.lead)

describe('a plan per head chef', () => {
  it('every head chef the sidebar shows, never helpers, free cooks or background jobs', () => {
    const all = [
      ag('A'), ag('B', { kind: 'outside' }), ag('A/1', { kind: 'subagent', parentId: 'A' }),
      ag('F', { kind: 'freecook', parentId: 'A' }), ag('J', { kind: 'outside', tab: 'Background' })
    ]
    expect(leads(all)).toEqual(['A', 'B'])
  })
  it('a quiet watched chef drops out; with none shown the most recent one with a plan stays, whatever its status', () => {
    const quiet = ag('Q', { kind: 'outside', lastActivity: NOW - HOUR })
    expect(leads([ag('A'), quiet])).toEqual(['A'])
    expect(leads([quiet])).toEqual(['Q'])
    const old = ag('old', { status: 'done', lastActivity: NOW - 3 * HOUR })
    const newer = ag('new', { status: 'failed', lastActivity: NOW - 2 * HOUR })
    expect(leads([old, newer, quiet])).toEqual(['Q'])
    expect(leads([old, newer, quiet], events('old', 'new'))).toEqual(['new'])
    expect(leads([ag('A'), old])).toEqual(['A'])
  })
  it('sends what changed, and an empty plan for a chef that is gone', () => {
    const last = new Map<string, string>()
    const two = [ag('A'), ag('B')]
    expect(changedPlans(last, plans(two, events('A', 'B'))).map((u) => u.lead)).toEqual(['A', 'B'])
    expect(changedPlans(last, plans(two, events('A', 'B')))).toEqual([])
    expect(changedPlans(last, plans([ag('A', { status: 'done' }), ag('B')], events('A', 'B')))).toEqual([{ lead: 'A', session: '', tab: '', plan: null }])
  })
  it('the plan is that of the conversation the pane holds now', () => {
    const ev = new Map([['A', write('Old step')], ['N', write('New step')]])
    const at = (held: string) => plans([ag('A')], ev, () => held).map((u) => [u.session, u.plan!.steps[0].task])
    expect(at('N')).toEqual([['N', 'New step']]) // after /clear
    expect(at('A')).toEqual([['A', 'Old step']]) // after /resume back
    expect(at('M')).toEqual([])
  })
})

describe('where plan writes are kept', () => {
  it("a chef's by its conversation, a helper's under its own id (its summary reads them; the chef's plan does not)", () => {
    expect(planKey('pane', 'N')).toBe('N')
    expect(planKey('pane/agent-1', 'N')).toBe('pane/agent-1')
  })
})

describe('Approve reaches only the chef on the card', () => {
  const ok = (lead: string, o: Partial<Todo> = {}): Todo => ({ id: 'ap', text: 'Ship it', sessionId: lead, conversation: lead, created: 5, source: 'approval', done: true, delivery: 'queued', ...o })
  const can = (a: Agent | undefined, ev: AgentEvent[] | undefined, todos: Todo[] = [], conversation = a?.id ?? 'A'): boolean => canApprove(a, conversation, ev, 'Ship it', todos)
  it('two chefs with the same step: one approval does not count for the other', () => {
    expect(can(ag('A'), write('Ship it'))).toBe(true)
    expect(can(ag('A'), write('Ship it'), [ok('A')])).toBe(false)
    expect(can(ag('B'), write('Ship it'), [ok('A')])).toBe(true)
    expect(can(ag('A'), write('Ship it'), [ok('A', { delivery: 'not-delivered' })])).toBe(true)
  })
  it('nothing for a chef that is gone, ended, only watched, or no longer lists the step as done', () => {
    for (const a of [undefined, ag('A', { status: 'done' }), ag('A', { status: 'failed' }), ag('A', { kind: 'outside' })])
      expect(can(a, write('Ship it'))).toBe(false)
    expect(can(ag('A'), write('Other'))).toBe(false)
    expect(can(ag('A'), undefined)).toBe(false)
    for (const status of ['todo', 'doing', 'dropped']) expect(can(ag('A'), [...write('Ship it'), ...write('Ship it', status, 2)])).toBe(false)
  })
  it('an approval counts for its own conversation and the step as it was done then', () => {
    const redone = [...write('Ship it'), ...write('Ship it', 'doing', 7), ...write('Ship it', 'done', 9)]
    expect(can(ag('A'), redone, [ok('A')])).toBe(true)
    expect(can(ag('A'), [...write('Ship it'), ...write('Ship it', 'done', 9)], [ok('A')])).toBe(false) // written again, still done
    expect(can(ag('A'), write('Ship it'), [ok('A')], 'N')).toBe(true) // the same words after /clear
    expect(can(ag('P'), write('Ship it'), [ok('A')], 'A')).toBe(false) // resumed in another pane
    expect(can(ag('A'), write('Ship it'), [ok('A', { conversation: undefined })])).toBe(false) // given before conversations were kept
  })
  it('a queued approval stands only while the pane holds that conversation and the step is still that done one', () => {
    expect(approvalStands(ok('A'), 'A', write('Ship it'))).toBe(true)
    expect(approvalStands(ok('A'), 'N', write('Ship it'))).toBe(false)
    expect(approvalStands(ok('A'), 'A', [...write('Ship it'), ...write('Ship it', 'dropped', 7)])).toBe(false)
    expect(approvalStands(ok('A'), 'A', [...write('Ship it'), ...write('Ship it', 'todo', 7), ...write('Ship it', 'done', 9)])).toBe(false)
    expect(approvalStands(ok('A'), 'A', undefined)).toBe(false)
  })
})
