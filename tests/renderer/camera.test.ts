import { describe, it, expect } from 'vitest'
import { zoomAt, toWorld } from '../../src/renderer/camera'

describe('camera', () => {
  it('zooming keeps the point under the cursor still', () => {
    const c = zoomAt({ x: 10, y: 20, k: 1 }, 300, 200, 2)
    const before = toWorld({ x: 10, y: 20, k: 1 }, 300, 200)
    expect(toWorld(c, 300, 200)).toEqual(before)
    expect(zoomAt(c, 0, 0, 100).k).toBe(3)
  })
})
