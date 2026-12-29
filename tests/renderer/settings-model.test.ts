import { describe, it, expect } from 'vitest'
import { contrast, cssVars, fontStack, OAK } from '../../src/renderer/settings-model'
import { DEFAULT_CONFIG } from '../../src/main/config'

describe('settings-model', () => {
  it('defaults override nothing but the accent', () => {
    const v = cssVars(DEFAULT_CONFIG)
    expect(Object.entries(v).filter(([k, x]) => x && k !== '--accent')).toEqual([])
  })
  it('non-default values become variables', () => {
    const v = cssVars({ ...DEFAULT_CONFIG, accent: '#112233', uiFont: 'Cascadia Mono', uiFontSize: 13, paneFontSize: 12 })
    expect(v).toMatchObject({ '--accent': '#112233', '--font': '"Cascadia Mono", monospace', '--ui-size': '13px', '--pane-font': '12px' })
  })
  it('text on the accent is dark on a light accent and cream on a dark one', () => {
    const on = (accent: string): string => cssVars({ ...DEFAULT_CONFIG, accent })['--on-accent']
    expect(on('#ffee88')).toBe('') // the stylesheet default, dark
    expect(on('#112233')).toBe('var(--cream)')
  })
  it('a mid-tone accent, where neither reaches 4.5:1, gets pure black or white', () => {
    const on = (accent: string): string => cssVars({ ...DEFAULT_CONFIG, accent })['--on-accent']
    expect(on('#777777')).toBe('#000000')
    expect(on('#c0392b')).toBe('#ffffff')
  })
  it('accent text is lightened to 4.5:1 in both themes, and gold is left alone', () => {
    for (const theme of ['black', 'grey'] as const) {
      expect(cssVars({ ...DEFAULT_CONFIG, theme })['--accent-text']).toBe('')
      for (const accent of ['#3b5bdb', '#000000', '#c0392b'])
        expect(contrast(cssVars({ ...DEFAULT_CONFIG, theme, accent })['--accent-text'], OAK[theme])).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('monospace fallback for code fonts', () => {
    expect(fontStack('Source Code Pro')).toBe('"Source Code Pro", monospace')
  })
})
