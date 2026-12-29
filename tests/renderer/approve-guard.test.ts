import { describe, it, expect, vi, afterEach } from 'vitest'
import { approveGuard, heldKey, SETTLE_MS } from '../../src/renderer/approve-guard'

afterEach(() => vi.useRealTimers())

describe('approveGuard', () => {
  it('rests while the cards change, and never takes the second half of a double-click', () => {
    vi.useFakeTimers()
    const redraw = vi.fn()
    const g = approveGuard(redraw)
    g.cards('a,b')
    expect(g.blocks({ detail: 1 })).toBe(true)
    vi.advanceTimersByTime(SETTLE_MS + 20)
    expect(redraw).toHaveBeenCalledOnce()
    expect(g.blocks({ detail: 1 })).toBe(false)
    expect(g.blocks({ detail: 0 })).toBe(false) // a key press
    expect(g.blocks({ detail: 2 })).toBe(true)
    g.cards('a,b') // nothing moved
    expect(g.resting()).toBe(false)
    g.cards('b')
    expect(g.resting()).toBe(true)
  })
})

describe('heldKey', () => {
  it('a held Enter presses a button once, and typing is left alone', () => {
    const stopped = (repeat: boolean, key: string, tagName: string): boolean => {
      const preventDefault = vi.fn()
      heldKey({ repeat, key, target: { tagName } as unknown as EventTarget, preventDefault, stopImmediatePropagation: vi.fn() })
      return preventDefault.mock.calls.length > 0
    }
    expect(stopped(true, 'Enter', 'BUTTON')).toBe(true)
    expect(stopped(false, 'Enter', 'BUTTON')).toBe(false)
    expect(stopped(true, 'Enter', 'TEXTAREA')).toBe(true) // that press opened a terminal: it does not type there
    expect(stopped(false, 'Enter', 'TEXTAREA')).toBe(false)
    expect(stopped(true, 'Enter', 'TEXTAREA')).toBe(false) // held in the terminal itself
    expect(stopped(true, 'Tab', 'BUTTON')).toBe(false)
  })
})
