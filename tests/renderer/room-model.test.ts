import { DRAFT } from '../../src/renderer/sidebar-model'
import { describe, expect, it } from 'vitest'
import { labels, namedIn, sendNote, typedName, wakes } from '../../src/renderer/room-model'
import type { RoomMember } from '../../src/shared/types'

const m = (n: number, name: string, reach: RoomMember['reach'] = 'now'): RoomMember => ({ id: 'id' + n, handle: 'c' + n, name, folder: '', reach })
const all = [m(1, 'Site'), m(2, 'Site lead', 'busy'), m(3, 'Menu'), m(4, 'menu'), m(5, 'Everyone here'), m(12, 'c1 helper', 'draft')]

describe('names in the owner’s text', () => {
  it('a name that could mean another agent, or everyone, gets its handle', () => {
    expect([...labels(all).values()]).toEqual(['Site', 'Site lead', 'c3 Menu', 'c4 menu', 'c5 Everyone here', 'c12 c1 helper'])
  })
  it('finds exactly who is meant', () => {
    const who = (t: string): unknown => namedIn(t, all)
    expect(who('@Site lead, look')).toEqual(['id2'])
    expect(who('(@site) and @C3 and @c4 menu.')).toEqual(['id1', 'id3', 'id4'])
    expect(who('@c12: hello @c1')).toEqual(['id12', 'id1'])
    expect(who('@c5 Everyone here')).toEqual(['id5'])
    expect(who('Mail me@site.org, @Sites, @c123, @Menu, Site, @everyones')).toEqual([])
    expect(who('Hello @Everyone!')).toBe('everyone')
  })
  it('knows what is being typed', () => {
    expect(['@', 'hi @Si', '(@Site le', 'me@si', '@Site\nx', '@a @b'].map(typedName)).toEqual(['', 'si', 'site le', undefined, undefined, 'b'])
  })
})

it('says before Send what it does, and after it what came of each name', () => {
  expect(sendNote([], all, 4)).toBe('Wakes nobody. Agents see it when they read the room.')
  expect(sendNote('everyone', all, 4)).toBe('Answers now: 4. When they finish: 1. After something from you in their terminal: 1. Not reached: 4. Each one uses a turn, and a long, old conversation may be read again in full.')
  expect(sendNote(['id2'], all, 4)).toBe('When they finish: 1. Each one uses a turn, and a long, old conversation may be read again in full.')
  expect(sendNote('everyone', [], 2)).toBe('Not reached: 2.')
  expect(wakes([{ name: 'A', handle: 'c1', state: 'limit' }, { name: 'B', handle: 'c2', state: 'woken' }, { name: 'C', handle: 'c3', state: 'limit' }], 10)).toEqual([{ what: 'Woken', who: 'B (c2)' }, { what: 'Not woken, today’s 10 are used', who: 'A (c1), C (c3)' }])
})

it('says where a text for an AI goes, and what came of it', () => {
  const ai = (id: string, handle: string, name: string, along: string[] = []): RoomMember => ({ id, handle, name, folder: '', reach: 'now', along })
  const list = [m(1, 'Site'), ai('ai:google', 'gemini', 'Gemini', ['Grok 9']), ai('ai:or:google/gemini-9-pro', 'gemini-9-pro', 'Gemini 9 Pro')]
  expect(namedIn('@gemini-9-pro and @Gemini 9 Pro', list)).toEqual(['ai:or:google/gemini-9-pro'])
  expect(namedIn('@Gemini, hi', list)).toEqual(['ai:google'])
  expect(sendNote(['ai:google'], list, 0)).toBe('Goes to Google (free: may be read), with what you wrote to Grok 9 and the answers.')
  expect(sendNote(['ai:or:google/gemini-9-pro'], list, 0)).toBe('Goes to OpenRouter and Google.')
  expect(sendNote(['id1', 'ai:google'], list, 0)).toMatch(/^Answers now: 1\. Each one uses a turn.* Goes to Google/)
  expect(sendNote('everyone', list, 0)).toMatch(/^Answers now: 1\..*AIs are not asked: name them instead\.$/)
  const named = (state: 'read' | 'failed' | 'ask', why?: string) => wakes([{ name: 'Gemini', handle: 'gemini', state, ai: true, why }], 10)
  expect([named('read'), named('ask'), named('failed', 'No answer in time.')]).toEqual([[{ what: 'Answered', who: 'Gemini' }], [{ what: 'Waits for you', who: 'Gemini' }], [{ what: 'Gemini did not answer', who: 'No answer in time.' }]])
})

it('says why a named chef is not woken yet', () => {
  const who = (handle: string, reach: RoomMember['reach']): RoomMember => ({ id: handle, handle, name: handle, folder: '', reach })
  const due = ['c1', 'c2', 'c3'].map((handle) => ({ name: handle, handle, state: 'due' as const }))
  expect(wakes(due, 10, [who('c1', 'draft'), who('c2', 'busy'), who('c3', 'now')])).toEqual([
    { what: 'Will be woken', who: `c1 (c1). ${DRAFT}` },
    { what: 'Will be woken', who: 'c2 (c2). It goes when it has finished what it does now.' },
    { what: 'Will be woken', who: 'c3 (c3)' }
  ])
})
