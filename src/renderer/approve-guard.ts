// When the cards change, Approve can land under a pointer that is already clicking: it rests until the owner can have seen it.
export const SETTLE_MS = 500

/** A held Enter presses a button once: its repeats would answer whatever takes that button's place, or the focus. */
let onButton = false // the Enter that is down began on a button
export function heldKey(e: Pick<KeyboardEvent, 'repeat' | 'key' | 'target' | 'preventDefault' | 'stopImmediatePropagation'>): void {
  const button = (e.target as Element | null)?.tagName === 'BUTTON'
  if (!e.repeat) onButton = button && e.key === 'Enter'
  // stopped too: the button may have moved the focus into a terminal, which would type the repeats
  else if (e.key === 'Enter' && (button || onButton)) (e.preventDefault(), e.stopImmediatePropagation())
}

export function approveGuard(redraw: () => void) {
  let sig = ''
  let until = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const resting = (): boolean => performance.now() < until
  return {
    /** Call on every draw with what the cards are; `redraw` runs once the rest is over. */
    cards(next: string): void {
      if (next === sig) return
      sig = next
      until = performance.now() + SETTLE_MS
      clearTimeout(timer)
      timer = setTimeout(redraw, SETTLE_MS + 20)
    },
    resting,
    stop: (): void => clearTimeout(timer),
    /** True when this click must not approve: the second half of a double-click is never an answer. */
    blocks: (e: { detail: number }): boolean => e.detail > 1 || resting()
  }
}
