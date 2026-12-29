import { describe, it, expect } from 'vitest'
import { keepTabs } from '../../src/renderer/panel-model'

describe('panel tabs', () => {
  const close = (active: string, ...gone: string[]) => keepTabs(['a', 'b', 'c'], active, (id) => !gone.includes(id))
  it('closing another tab leaves the active one', () => expect(close('b', 'a')).toEqual({ tabs: ['b', 'c'], active: 'b' }))
  it('closing the active one shows its right neighbour, else its left', () => {
    expect(close('b', 'b').active).toBe('c')
    expect(close('c', 'c').active).toBe('b')
    expect(close('a', 'a', 'b').active).toBe('c')
    expect(close('b', 'b', 'c').active).toBe('a')
  })
  it('closing the last one leaves none', () => expect(close('a', 'a', 'b', 'c')).toEqual({ tabs: [], active: '' }))
})
