import { describe, it, expect } from 'vitest'
import { fitHeight, maxSection } from '../../src/renderer/splitter-model'

describe('sections', () => {
  it('maxSection leaves 64 px for Agents', () => {
    expect(maxSection(600, 100)).toBe(436)
    expect(maxSection(100, 100)).toBe(64)
  })
  it('a restored to-dos height shrinks so Agents and the footer keep room, never below 64', () => {
    expect(fitHeight(200, 800, 100)).toBe(200)
    expect(fitHeight(600, 500, 100)).toBe(336)
    expect(fitHeight(10, 800, 0)).toBe(64)
    expect(fitHeight(300, 100, 0)).toBe(64)
  })
})
