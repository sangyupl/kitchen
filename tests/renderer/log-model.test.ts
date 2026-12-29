import { describe, it, expect } from 'vitest'
import { splitCode, clipResult, mdLite, cut, todoItems } from '../../src/renderer/log-model'
import { classifyUser } from '../../src/shared/user-text'

describe('log-model', () => {
  it('splits inline code', () => {
    expect(splitCode('use `npm test` now')).toEqual([{ text: 'use ' }, { text: 'npm test', code: true }, { text: ' now' }])
  })
  it('leaves an unclosed backtick alone', () => expect(splitCode('a ` b')).toEqual([{ text: 'a ` b' }]))
  it('clips results to 3 lines plus a count', () => {
    expect(clipResult('1\n2\n3')).toBe('1\n2\n3')
    expect(clipResult('1\n2\n3\n4\n5')).toBe('1\n2\n3\n… +2 lines')
  })
  it('counts lines before cutting characters', () => {
    expect(clipResult('a'.repeat(400) + '\nb\nc\nd\ne', 3, 300)).toBe('a'.repeat(300) + '…' + '\n… +2 lines')
  })
  it('cut adds an ellipsis only when it cut', () => {
    expect(cut('abc', 5)).toBe('abc')
    expect(cut('abcdef', 3)).toBe('abc…')
  })
  it('hides system-injected turns', () => {
    for (const t of ['<system-reminder>x', '  <task-notification>y', '<local-command-stdout>z', '<command-name>/x', 'Caveat: the messages'])
      expect(classifyUser(t)).toBe('hide')
  })
  it("hides Claude Code's own notices", () => {
    for (const t of [
      '[Image: original 2000x1000, displayed at 1000x500. Multiply coordinates by 2.00 to map to original image.]',
      '[Usage limit reached; a short grace allowance applies]',
      '[Request interrupted by user]',
      '[Request interrupted by user for tool use]',
      'This session is being continued from a previous conversation that ran out of context.',
      '[SYSTEM NOTIFICATION - NOT USER INPUT] a note',
      'Base directory for this skill: X'
    ])
      expect(classifyUser(t)).toBe('hide')
    expect(classifyUser('[see the notes] please')).toBe('user')
  })
  it('flags helper-agent messages', () => {
    expect(classifyUser('Another Claude session sent a message:\n<agent-message from="a">')).toBe('helper')
    expect(classifyUser('see <agent-message from="a">hi')).toBe('helper')
  })
  it('passes real prompts', () => expect(classifyUser('fix the bug')).toBe('user'))
  it('mdLite: bold, headings, bullets, code', () => {
    expect(mdLite('a **b** `c`')).toEqual([{ text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', code: true }])
    expect(mdLite('## Title')).toEqual([{ text: 'Title', bold: true }])
    expect(mdLite('- one\n* two')).toEqual([{ text: '• one' }, { text: '\n' }, { text: '• two' }])
  })
  it('todoItems: statuses, caps, non-todo input', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ content: 'x'.repeat(200), status: i ? 'weird' : 'completed' }))
    const r = todoItems({ todos: many })!
    expect(r).toHaveLength(20)
    expect(r[0].status).toBe('completed')
    expect(r[1].status).toBe('pending')
    expect(r[0].text).toHaveLength(121)
    expect(todoItems({ todos: [{ content: 'a', status: 'in_progress' }] })).toEqual([{ text: 'a', status: 'in_progress' }])
    expect(todoItems({ command: 'ls' })).toBeUndefined()
    expect(todoItems(null)).toBeUndefined()
  })
})
