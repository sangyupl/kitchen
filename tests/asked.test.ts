import { describe, it, expect } from 'vitest'
import { Asked } from '../src/main/asked'
import { COOK_LINE, ROOM_LINE } from '../src/shared/user-text'
import type { AgentEvent } from '../src/shared/types'

const user = (text: string): AgentEvent => ({ kind: 'text', role: 'user', text, ts: 1 })

describe('Asked', () => {
  it('keeps the last 3 real prompts and the first; system texts are not prompts', () => {
    const a = new Asked()
    a.note('x', [user('one'), user('<system-reminder>no</system-reminder>'), user('Owner finished: buy screws.'), user('two'), user('three'), user('four'), user(COOK_LINE + 'Missing: tests.'), user(ROOM_LINE), user(`The kitchen-room plugin sent a message:\n${ROOM_LINE}\n\nThis is`)])
    expect(a.lead('x', false)).toEqual(['two', 'three', 'four'])
    expect(a.lead('x', true)).toEqual(['one'])
    expect(a.lead('nobody', true)).toEqual([])
  })
  it('an adopted session that was already announced (done before the adopt) hands over its prompts, not the old ones', () => {
    const a = new Asked()
    a.note('launch', [user('before the clear')])
    a.note('new', [user('after the clear')])
    a.adopt('new', 'launch', false) // the registry still knows `new`
    expect(a.lead('launch', false)).toEqual(['after the clear'])
    expect(a.lead('new', false)).toEqual(['after the clear']) // kept as long as its history
  })
  it('hook first: nothing from before the clear, later prompts count', () => {
    const a = new Asked()
    a.note('launch', [user('before the clear')])
    a.adopt('new', 'launch', true)
    expect(a.lead('launch', false)).toEqual([])
    a.note('launch', [user('after the clear')])
    expect(a.lead('launch', false)).toEqual(['after the clear'])
  })
  it('a dropped session is forgotten', () => {
    const a = new Asked()
    a.note('new', [user('x')])
    a.adopt('new', 'launch', true)
    expect(a.lead('new', false)).toEqual([])
  })
  it('a revived agent keeps its first prompt', () => {
    const a = new Asked()
    a.note('sub', [user('the task')])
    expect(a.lead('sub', true)).toEqual(['the task']) // nothing drops it when the agent finishes
  })
})
