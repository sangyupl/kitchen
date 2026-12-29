import type { Summary } from '../shared/types'

const ROWS: [keyof Summary, string][] = [['doing', 'Doing'], ['now', 'Now'], ['next', 'Next']]

/** Builds the three rows once, then only changes text, so nothing is rebuilt (or resized) on an update. */
export function renderStrip(host: HTMLElement, s: Summary, needsYou: boolean): void {
  if (!host.firstChild)
    for (const [, label] of ROWS) {
      const row = document.createElement('div')
      row.className = 'strip-row'
      const l = document.createElement('span')
      l.className = 'strip-label'
      l.textContent = label
      const t = document.createElement('span')
      t.className = 'strip-text'
      row.append(l, t)
      host.append(row)
    }
  ROWS.forEach(([k], i) => {
    const t = host.children[i].lastElementChild as HTMLElement
    if (t.textContent !== s[k]) ((t.textContent = s[k]), (t.title = s[k]))
  })
  host.children[1].classList.toggle('need', needsYou)
}
