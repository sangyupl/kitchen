import { describe, it, expect } from 'vitest'
import { backLine, below, boardNotes, chefsFor, closeAll, closedLine, movedNotes, needNotes, problemLine, type Group } from '../../src/renderer/bulletin-model'
import { needsYou } from '../../src/renderer/sidebar-model'
import type { Agent, BulletinIssue, Todo } from '../../src/shared/types'

const issue = (id: number, over: Partial<BulletinIssue> = {}): BulletinIssue =>
  ({ id, session: 's' + id, project: 'web', state: 'working', ended: false, created: id, messages: [], ...over })
const agent = (id: string, over: Partial<Agent> = {}): Agent =>
  ({ id, kind: 'launched', steerable: true, title: id, tab: 'web', status: 'running', filePath: '', lastActivity: Date.now(), ...over })
const view = (notes: ReturnType<typeof boardNotes>) => notes.map((n) => `${n.group} ${n.key}`)

describe('bulletin model', () => {
  const issues = [
    issue(1, { agent: 'a', session: 'a' }),
    issue(2, { agent: 'a', session: 'a' }),
    issue(3, { state: 'stopped' }),
    issue(4, { state: 'problem', project: 'menu' }),
    issue(5, { state: 'closed' })
  ]
  const ask: Todo = { id: 't', text: 'Which one?', source: 'question', sessionId: 'unfound', done: false, createdAt: 1 } as Todo
  const needs = needsYou([agent('a', { status: 'needs-you' }), agent('b', { status: 'needs-you', tab: 'menu' })], [ask], [])

  it('lays Needs you over the newest issue of the session, then areas in order, newest first', () => {
    expect(view(boardNotes(issues, needs))).toEqual(['needs i2', 'needs need:b', 'needs need:unfound', 'problem i4', 'working i1', 'stopped i3'])
  })

  it('matches a gone agent only by session, never an old conversation of a found one', () => {
    const old = issue(9, { session: 'b', state: 'stopped' })
    expect(view(boardNotes([old], needs.slice(1, 2)))).toEqual(['needs need:b', 'stopped i9'])
  })

  it('reports notes that changed area or were closed, not ones that came or went', () => {
    const before = new Map<string, Group>([['i1', 'working'], ['i2', 'needs'], ['i3', 'stopped'], ['i8', 'working']])
    const now = boardNotes([issue(1, { state: 'problem' }), issue(3, { state: 'stopped' })], [])
    expect(movedNotes(before, now, new Set(['i2']))).toEqual([{ key: 'i1', to: 'problem' }, { key: 'i2', to: 'closed' }])
  })

  it('a note that went back twice needs the owner; until then it says where it is', () => {
    const v = { verdict: { answer: 'not finished', why: 'Missing: tests' }, state: 'stopped' } as const
    const notes = [issue(1, { ...v, back: { n: 2, at: 'owner' } }), issue(2, { ...v, back: { n: 1, at: 'sent' } }), issue(3, { ...v, back: { n: 1, at: 'draft' } }), issue(4, v)]
    expect(view(boardNotes(notes, []))).toEqual(['needs i1', 'working i2', 'stopped i4', 'stopped i3'])
    expect(notes.map((n) => backLine(n).slice(0, 38))).toEqual(['Sent back twice and still not finished', 'Sent back to its chef (1 of 2)', 'Waits to go back to its chef (1 of 2).', ''])
  })

  it('the sidebar adds what needs the owner here, each thing once', () => {
    const help = { at: 'failed', command: 'npm test', times: 3, face: 0, cause: '', fix: '' } as const
    const notes = [issue(1, { state: 'problem', help }), issue(2, { state: 'stopped', back: { n: 2, at: 'owner' } }), issue(3, { state: 'problem', help, agent: 'a', session: 'a' }), issue(4)]
    const mine = needNotes(notes, needs) // a's note already is a's question
    expect(mine.map((n) => n.key)).toEqual(['i2', 'i1'])
    expect(needs.length + mine.length).toBe(boardNotes(notes, needs).filter((n) => n.group === 'needs').length)
  })

  it('says only what happened to a helper’s advice', () => {
    const say = (at: 'copy' | 'sent' | 'back', sent?: 'typed' | 'copied', ended = false): string =>
      problemLine(issue(1, { ended, help: { at, sent, command: 'npm test', times: 3, face: 0, cause: 'c', fix: '' } }))
    expect(say('back')).toContain('was not sent, and the command failed again')
    expect(say('back', 'typed')).toContain('did not solve it')
    expect(say('copy', undefined, true)).toContain('for a new chef')
    expect(say('sent', 'copied', true)).toContain('You copied')
  })

  it('counts the notes below the edge', () => {
    expect(below([100, 205, 207, 400], 200)).toBe(2)
  })
})

describe('the cook on the board', () => {
  it('hangs a note being checked under Checking, whatever its old verdict, but never one that needs you', () => {
    const verdict = { answer: 'waiting' as const, why: 'Waiting for your answer' }
    const issues = [issue(1, { state: 'stopped', checking: 'now', verdict }), issue(2, { state: 'problem', checking: 'soon' }), issue(3, { state: 'stopped', verdict }), issue(4, { agent: 'a', session: 'a', checking: 'soon' })]
    const needs = needsYou([agent('a', { status: 'needs-you' })], [], [])
    expect(view(boardNotes(issues, needs))).toEqual(['needs i4', 'checking i2', 'checking i1', 'stopped i3'])
  })

  it('puts notes with a word from the cook first under For you to check, Missing and Waiting before the rest', () => {
    const said = (answer: 'not finished' | 'waiting' | 'cannot tell' | 'not checked') => ({ state: 'stopped' as const, verdict: { answer, why: answer } })
    const issues = [issue(1, said('not finished')), issue(2, said('cannot tell')), issue(3, { state: 'stopped' }), issue(4, said('waiting')), issue(5, said('not checked')), issue(6, { state: 'stopped' })]
    expect(view(boardNotes(issues, []))).toEqual(['stopped i4', 'stopped i1', 'stopped i5', 'stopped i2', 'stopped i6', 'stopped i3'])
  })

  it('says who closed a note, with the cook’s reason only for its own', () => {
    const verdict = { answer: 'finished' as const, why: 'The page now loads.' }
    expect(closedLine(issue(1, { closedBy: 'cook', verdict }))).toEqual({ by: 'Closed by the Bulletin cook', why: 'The page now loads.' })
    expect(closedLine(issue(2, { closedBy: 'owner', verdict }))).toEqual({ by: 'Closed by you', why: '' })
  })
})

describe('Close all', () => {
  it('takes the notes under For you to check as shown, from two up', () => {
    const notes = boardNotes(
      [issue(1, { state: 'stopped' }), issue(2), issue(3, { state: 'stopped', project: 'menu' }), issue(4, { state: 'problem' }), issue(5, { state: 'closed' })],
      []
    )
    expect(closeAll(notes).map((n) => n.issue!.id)).toEqual([3, 1])
    expect(closeAll(notes.filter((n) => n.project === 'web'))).toEqual([]) // one: its own Close does
  })

  it('leaves the notes the cook has spoken on or is checking', () => {
    const verdict = { answer: 'not finished' as const, why: 'Missing: the phone layout' }
    const notes = boardNotes(
      [issue(1, { state: 'stopped' }), issue(2, { state: 'stopped', verdict }), issue(3, { state: 'stopped', verdict: { answer: 'not checked', why: 'Not checked' } }), issue(4, { state: 'stopped', checking: 'soon' }), issue(5, { state: 'stopped' })],
      []
    )
    expect(closeAll(notes).map((n) => n.issue!.id)).toEqual([5, 1])
  })
})

describe('who gets a new request', () => {
  const at = 'C:\\work\\web'
  const ids = (agents: Agent[], taken: string[] = []) => chefsFor(agents, at, new Set(taken)).map((p) => p.id)
  const free = (id: string, over: Partial<Agent> = {}): Agent => agent(id, { status: 'idle', cwd: at, ...over })

  it('suggests a free chef of that very folder started in Kitchen, else a new one', () => {
    expect(ids([agent('busy', { cwd: at }), free('ok'), free('far', { cwd: 'D:\\old\\web' }), free('out', { kind: 'outside' })])).toEqual(['ok', 'new', 'busy', 'out'])
    for (const w of ['held', 'draft'] as const) {
      const all = chefsFor([free('a')], at, new Set(), { a: w })
      expect([all.map((p) => p.id), all[1].note.slice(0, 13)]).toEqual([['new', 'a'], 'Not free yet.'])
    }
    expect(ids([free('a')], ['a'])).toEqual(['new', 'a']) // one already waits for it
    expect(ids([free('a'), agent('h', { kind: 'subagent', parentId: 'a' })])).toEqual(['new', 'a']) // its helper works
  })
})
