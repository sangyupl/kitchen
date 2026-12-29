import { describe, it, expect } from 'vitest'
import { actionOf, lastToolName } from '../../src/renderer/cook-action'
import type { Agent, AgentEvent, AgentStatus } from '../../src/shared/types'

const a = (status: AgentStatus): Agent => ({
  id: 'x',
  kind: 'subagent',
  steerable: false,
  title: '',
  tab: 't',
  status,
  filePath: '',
  lastActivity: 0
})

describe('cook action', () => {
  it('status wins over the tool', () => {
    expect(actionOf(a('needs-you'), 'Bash', false)).toBe('wait')
    expect(actionOf(a('done'), 'Bash', true)).toBe('leave')
    expect(actionOf(a('failed'), 'Bash', true)).toBe('leave')
    expect(actionOf(a('running'), 'Bash', false)).toBe('idle')
  })
  it.each([
    ['read', ['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']],
    ['chop', ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']],
    ['stove', ['Bash', 'PowerShell', 'BashOutput']],
    [
      'web',
      [
        'WebSearch',
        'WebFetch',
        'mcp__claude-in-chrome__navigate',
        'mcp__x__browser_batch',
        'mcp__vercel__web_fetch_vercel_url'
      ]
    ],
    ['call', ['Agent', 'Task', 'SendMessage']],
    ['stir', ['TodoWrite', 'mcp__blender__look', 'BrowserThing', undefined]]
  ])('%s', (action, tools) => {
    for (const t of tools) expect(actionOf(a('running'), t, true), String(t)).toBe(action)
  })
  it('the last tool is forgotten once the agent writes', () => {
    const use: AgentEvent = { kind: 'tool_use', id: '1', name: 'Read', input: {}, ts: 1 }
    const result: AgentEvent = {
      kind: 'tool_result',
      toolUseId: '1',
      text: '',
      isError: false,
      ts: 2
    }
    const say: AgentEvent = { kind: 'text', role: 'assistant', text: 'ok', ts: 3 }
    expect(lastToolName([use, result])).toBe('Read')
    expect(lastToolName([use, result, say])).toBeUndefined()
    expect(lastToolName(undefined)).toBeUndefined()
  })
})
