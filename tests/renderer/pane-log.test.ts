import { describe, expect, it } from 'vitest'
import { atBottom } from '../../src/renderer/pane-log'

describe('atBottom', () => {
  it('is false when scrolled to the top', () => expect(atBottom(0, 100, 500)).toBe(false))
  it('is true within 20 px of the end', () => {
    expect(atBottom(385, 100, 500)).toBe(true)
    expect(atBottom(400, 100, 500)).toBe(true)
  })
  it('is false just beyond 20 px', () => expect(atBottom(379, 100, 500)).toBe(false))
})
