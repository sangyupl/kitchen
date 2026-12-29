import { describe, it, expect } from 'vitest'
import { slimEvent } from '../../src/shared/slim'
import type { AgentEvent } from '../../src/shared/types'

describe('slimEvent', () => {
  it('cuts text, results and tool inputs, keeping what the pane log shows', () => {
    const big = 'x'.repeat(5000)
    const evs: AgentEvent[] = [
      { kind: 'text', role: 'assistant', text: big, ts: 1 },
      { kind: 'tool_result', toolUseId: 't', text: big, isError: false, ts: 1 },
      { kind: 'tool_use', id: 't', name: 'Bash', input: { command: big, extra: big }, ts: 1 },
      { kind: 'tool_use', id: 'u', name: 'Odd', input: { a: big }, ts: 1 }
    ]
    for (const e of evs) {
      expect(JSON.stringify(slimEvent(e)).length).toBeLessThan(800)
    }
    expect(evs.map(slimEvent)).toMatchObject([
      { text: 'x'.repeat(600) + '…' },
      { text: 'x'.repeat(300) + '…' },
      { input: { command: 'x'.repeat(100) } },
      { input: { command: JSON.stringify({ a: big }).slice(0, 100) } }
    ])
  })
  it('keeps a capped todos list for TodoWrite', () => {
    const todos = Array.from({ length: 30 }, () => ({ content: 'y'.repeat(300), status: 'pending', activeForm: 'z'.repeat(300) }))
    const s = slimEvent({ kind: 'tool_use', id: 't', name: 'TodoWrite', input: { todos }, ts: 1 })
    const t = (s as { input: { todos: { content: string }[] } }).input.todos
    expect(t).toHaveLength(20)
    expect(t[0].content).toHaveLength(120)
    expect(JSON.stringify(s)).not.toContain('activeForm')
  })
  it('keeps SendMessage to', () =>
    expect(slimEvent({ kind: 'tool_use', id: '1', name: 'SendMessage', input: { to: 'main', message: 'hi' }, ts: 0 })).toMatchObject({ input: { to: 'main' } }))
  it('keeps a shell description next to the command', () => {
    const e: AgentEvent = { kind: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls', description: 'd'.repeat(300) }, ts: 1 }
    const s = slimEvent(e) as { input: { command: string; description: string } }
    expect(s.input.command).toBe('ls')
    expect(s.input.description).toHaveLength(100)
  })
})
