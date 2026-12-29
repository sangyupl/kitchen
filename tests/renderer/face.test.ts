import { describe, it, expect } from 'vitest'
import { aiAgent, lookOf, updateLooks } from '../../src/renderer/face'
import type { Agent } from '../../src/shared/types'

const ag = (id: string): Agent => ({ id, kind: 'launched', steerable: true, title: id, tab: 't', status: 'running', filePath: '', lastActivity: 0 })

describe('looks', () => {
  it('an agent missing for one update keeps its face; unknown ids get 0', () => {
    updateLooks([ag('one'), ag('two')])
    const two = lookOf('two')
    updateLooks([ag('one')])
    updateLooks([ag('three'), ag('one')])
    expect(lookOf('two')).toBe(two)
    expect(lookOf('nobody')).toBe(0)
  })
})

describe('AIs of other companies', () => {
  it('an NVIDIA model carries its maker, so its chip is not "?"', () => {
    expect(aiAgent('ai:or:nvidia/nemo-3:free').model).toBe('nvidia')
  })
})
