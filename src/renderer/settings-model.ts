import type { KitchenConfig } from '../shared/types'

export const UI_FONTS = ['Chakra Petch', 'Segoe UI', 'Source Code Pro', 'Cascadia Mono']
export const DEFAULT_UI_FONT = 'Chakra Petch' // = the stylesheet's own --font stack, so it needs no override

// font-family value for a validated font name (main only allows [A-Za-z0-9 ._-])
export const fontStack = (name: string): string =>
  `"${name}", ${/mono|code|consolas/i.test(name) ? 'monospace' : 'system-ui, sans-serif'}`

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a: string, b: string): number => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05)
const [INK, CREAM] = ['#1d1309', '#f1e7cc'] // --ink and --cream
// Text on the accent: the better of the two, or pure black or white when neither reaches 4.5:1 (one of those always does). The hover shade moves away from the text.
const onAccent = (accent: string): Record<string, string> => {
  const better = (dark: string, light: string): string => (contrast(accent, light) > contrast(accent, dark) ? light : dark)
  const ours = better(INK, CREAM)
  const text = contrast(accent, ours) >= 4.5 ? ours : better('#000000', '#ffffff')
  const light = text === CREAM || text === '#ffffff'
  return { '--on-accent': text === INK ? '' : text === CREAM ? 'var(--cream)' : text, '--accent-lift': light ? 'var(--ink)' : '' }
}

// The lightest surface accent text sits on: --oak of each theme in styles.css (the selected row).
export const OAK = { black: '#3a2a20', grey: '#47352a' }
// Accent text: the accent, lightened only as far as 4.5:1 needs. '' = the accent itself passes.
const accentText = (accent: string, under: string): string => {
  let shade = accent
  for (let t = 1; contrast(shade, under) < 4.5; t++)
    shade = '#' + [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16)).map((c) => Math.round(c + ((255 - c) * t) / 50).toString(16).padStart(2, '0')).join('')
  return shade === accent ? '' : shade
}

// CSS variables for :root. An empty string means "remove the override" (stylesheet default applies).
export const cssVars = (c: KitchenConfig): Record<string, string> => ({
  '--accent': c.accent,
  ...onAccent(c.accent),
  '--accent-text': accentText(c.accent, OAK[c.theme]),
  '--font': c.uiFont === DEFAULT_UI_FONT ? '' : fontStack(c.uiFont),
  '--ui-size': c.uiFontSize === 14 ? '' : `${c.uiFontSize}px`,
  '--pane-font': c.paneFontSize === 13 ? '' : `${c.paneFontSize}px`
})
