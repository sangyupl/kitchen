import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'

interface Term {
  term: Terminal
  fit: FitAddon
  opened: boolean
  ro?: ResizeObserver
  refit?: () => void
  cols?: number
  rows?: number
}
// Windows Terminal "Campbell" colours; background, text and cursor are the Kitchen's Soot and Cream
const THEME = {
  background: '#17110e', foreground: '#f1e7cc', cursor: '#f1e7cc', selectionBackground: 'rgba(241,231,204,0.2)',
  black: '#17110e', red: '#c50f1f', green: '#13a10e', yellow: '#c19c00', blue: '#0037da', magenta: '#881798', cyan: '#3a96dd', white: '#cccccc',
  brightBlack: '#767676', brightRed: '#e74856', brightGreen: '#16c60c', brightYellow: '#f9f1a5', brightBlue: '#3b78ff', brightMagenta: '#b4009e', brightCyan: '#61d6d6', brightWhite: '#f2f2f2'
}
const terms = new Map<string, Term>()
let held = false
let fontSize = 13
let bg = THEME.background

// Settings -> theme: xterm paints its own background, so it needs the surface colour too.
export function setTerminalBackground(c: string): void {
  if (c === bg) return
  bg = c
  for (const t of terms.values()) t.term.options.theme = { ...THEME, background: c, black: c }
}

// Settings -> pane font size: new terminals use it; open ones are refit once.
export function setTerminalFontSize(n: number): void {
  if (n === fontSize) return
  fontSize = n
  for (const [id, t] of terms) {
    t.term.options.fontSize = n
    if (!t.opened) continue
    try {
      t.fit.fit()
      ;[t.cols, t.rows] = [t.term.cols, t.term.rows]
      window.wall.resize(id, t.term.cols, t.term.rows)
    } catch {
      /* host hidden: the ResizeObserver refits later */
    }
  }
}

// While a splitter is dragged the ResizeObserver stays quiet; on release every terminal refits once.
export function holdRefit(on: boolean): void {
  held = on
  if (!on) for (const t of terms.values()) t.refit?.()
}

/** Plain F6 moves the focus and never reaches Claude; every other key does. */
export const isF6 = (e: KeyboardEvent): boolean => e.key === 'F6' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey

// Created on first use so pty output that arrives before the pane exists is not lost.
function ensure(id: string): Term {
  let t = terms.get(id)
  if (!t) {
    const term: Terminal = new Terminal({
      fontSize,
      lineHeight: 1.15,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      convertEol: false,
      cursorBlink: true,
      // without xterm's own warning; the main process lets only http and https through. A link's text can lie, so its address shows on hover
      linkHandler: {
        activate: (_e, url) => void window.open(url),
        hover: (_e, url) => void (term.element!.title = url),
        leave: () => void term.element!.removeAttribute('title')
      },
      theme: { ...THEME, background: bg, black: bg }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.attachCustomKeyEventHandler((e) => !isF6(e)) // its key-up too
    term.onData((d) => window.wall.write(id, d))
    t = { term, fit, opened: false }
    terms.set(id, t)
  }
  return t
}

export const feedTerminal = (id: string, data: string): void => ensure(id).term.write(data)

export function mountTerminal(id: string, host: HTMLElement): void {
  const t = ensure(id)
  t.term.open(host)
  t.opened = true
  const refit = (): void => {
    if (held || !host.clientWidth || !host.clientHeight) return
    t.fit.fit()
    if (t.cols === t.term.cols && t.rows === t.term.rows) return // unchanged: no pty resize
    ;[t.cols, t.rows] = [t.term.cols, t.term.rows]
    window.wall.resize(id, t.term.cols, t.term.rows)
  }
  t.refit = refit
  t.ro = new ResizeObserver(refit)
  t.ro.observe(host)
  refit()
}

export const focusTerminal = (id: string): void => terms.get(id)?.term.focus()

export function disposeTerminal(id: string): void {
  const t = terms.get(id)
  if (!t) return
  t.ro?.disconnect()
  t.term.dispose()
  terms.delete(id)
}
