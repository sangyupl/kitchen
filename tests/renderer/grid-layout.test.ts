import { describe, it, expect } from 'vitest'
import { askSurvives } from '../../src/renderer/grid-layout'
import type { Agent, AgentStatus } from '../../src/shared/types'

const L = (id: string, status: AgentStatus): Agent => ({ id, kind: 'launched', steerable: true, title: id, tab: 't', status, filePath: id, lastActivity: 0 })

describe('askSurvives', () => {
  it('the question ends on the move to needs-you or finished, not while it stays that way', () => {
    expect(askSurvives('running', L('a', 'running'))).toBe(true)
    expect(askSurvives('running', L('a', 'needs-you'))).toBe(false)
    expect(askSurvives('needs-you', L('a', 'needs-you'))).toBe(true)
    expect(askSurvives('running', L('a', 'done'))).toBe(false)
  })
})
