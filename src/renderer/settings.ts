import './settings.css'
import { icon } from './icons'
import type { KitchenConfig, SettingsState } from '../shared/types'
import { aisSection } from './ais-view'
import { usedToday } from './room-model'
import { cssVars, UI_FONTS } from './settings-model'
import { setTerminalFontSize, setTerminalBackground } from './pane-terminal'

let cfg: KitchenConfig | null = null
let info: SettingsState['info'] | null = null
let onApply: () => void = () => {}
let overlay: HTMLElement | null = null
let returnFocus: Element | null = null

export const summariesOn = (): boolean => cfg?.summaries ?? false
/** undefined = the settings are not read yet */
export const cookOn = (): boolean | undefined => cfg?.bulletinCook
export const COOK_SENDS = 'It sends your requests and chat messages and the answers, edits and command results of your sessions to Claude, closes finished notes by itself, sends unfinished work back to a chef started in Kitchen (twice at most), and uses your Claude limits, at most 30 checks a day and 5 for one note.'
/** The board's button; the same setting as the switch here. Rejects when it could not be saved. */
export const turnOnCook = async (): Promise<void> => apply(await window.wall.setSettings({ bulletinCook: true }))

function apply(c: KitchenConfig): void {
  const prev = cfg
  cfg = c
  const root = document.documentElement
  for (const [k, v] of Object.entries(cssVars(c))) v ? root.style.setProperty(k, v) : root.style.removeProperty(k)
  root.dataset.density = c.density
  root.dataset.theme = c.theme === 'grey' ? 'walnut' : 'soot' // the saved values predate the shade names
  setTerminalBackground(getComputedStyle(root).getPropertyValue('--soot').trim())
  setTerminalFontSize(c.paneFontSize)
  if (!prev || prev.summaries !== c.summaries) onApply() // the summaries setting changes the strips
  if (prev?.bulletinCook !== c.bulletinCook) window.dispatchEvent(new Event('cook-setting')) // the board shows it
}

export function initSettings(rerender: () => void): void {
  onApply = rerender
  void window.wall.getSettings().then((s) => {
    info = s.info
    apply(s.config)
  })
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === ',') (e.preventDefault(), void openSettings())
  })
  const gear = document.querySelector<HTMLElement>('[title="Settings"]')
  if (gear) gear.onclick = () => void openSettings()
}

let redraw: (() => void) | null = null // re-renders the open section from `cfg`

// Never rejects: on failure show an error in the modal and re-sync from main's last good state.
async function save(patch: Partial<KitchenConfig>): Promise<void> {
  try {
    apply(await window.wall.setSettings(patch))
    overlay?.querySelector('.st-err')?.remove()
  } catch {
    try {
      apply((await window.wall.getSettings()).config)
    } catch {
      /* keep what we have */
    }
    const body = overlay?.querySelector('.st-body')
    if (body && !body.querySelector('.st-err')) body.prepend(h('div', 'st-err', "Couldn't save settings", { role: 'alert' }))
    const err = body?.querySelector('.st-err')
    redraw?.()
    if (err) overlay?.querySelector('.st-body')?.prepend(err)
  }
}

// ---- tiny DOM helpers (textContent only) ----
function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '', attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  return e
}
let uid = 0
function row(name: string, desc: string, control: HTMLElement): HTMLElement {
  const id = `st-${++uid}`
  const r = h('div', 'st-row')
  const left = h('div', 'st-info')
  left.append(h('div', 'st-name', name, { id }), h('div', 'st-desc', desc))
  // wrappers (div) label their first control instead of themselves
  ;(control.tagName === 'DIV' ? control.querySelector('input, button, select') : control)?.setAttribute('aria-labelledby', id)
  r.append(left, control)
  return r
}
const group = (title: string, ...rows: HTMLElement[]): HTMLElement => {
  const g = h('section', 'st-group')
  g.append(h('h3', 'st-gh', title), ...rows)
  return g
}
function toggle(key: 'notifyNeedsYou' | 'flashTaskbar' | 'notifyBackgroundFail' | 'quietHours' | 'summaries' | 'everyoneRoom' | 'bulletinCook' | 'helpers' | 'showAutoMemory'): HTMLElement {
  const b = h('button', 'switch', '', { role: 'switch', type: 'button' })
  const sync = (): void => b.setAttribute('aria-checked', String(cfg![key]))
  sync()
  b.onclick = () => void save({ [key]: !cfg![key] }).then(sync)
  return b
}
function select(opts: [string, string][], value: string, on: (v: string) => void): HTMLSelectElement {
  const s = h('select', 'field')
  for (const [v, label] of opts) s.append(new Option(label, v, false, v === value))
  s.onchange = () => on(s.value)
  return s
}
function num(value: number, min: number, max: number, on: (v: number) => void): HTMLInputElement {
  const i = h('input', 'field st-num', '', { type: 'number', min: String(min), max: String(max), step: '1' })
  i.value = String(value)
  i.onchange = () => {
    const v = Math.round(Number(i.value))
    on(Math.min(max, Math.max(min, Number.isFinite(v) ? v : value)))
  }
  return i
}

// ---- sections ----
function appearance(): HTMLElement[] {
  const c = cfg!
  const accent = h('input', 'st-color', '', { type: 'color' })
  accent.value = c.accent
  accent.onchange = () => void save({ accent: accent.value })
  const fontIn = h('input', 'field', '', { type: 'text', list: 'st-fonts', maxlength: '64', spellcheck: 'false' })
  fontIn.value = c.uiFont
  const dl = h('datalist', '', '', { id: 'st-fonts' })
  for (const f of UI_FONTS) dl.append(new Option(f))
  fontIn.onchange = () => void save({ uiFont: fontIn.value }).then(() => (fontIn.value = cfg!.uiFont))
  const fontBox = h('div', 'st-inline')
  fontBox.append(fontIn, dl)
  const size = (k: 'uiFontSize' | 'paneFontSize', lo: number, hi: number): HTMLInputElement =>
    num(c[k], lo, hi, (v) => void save({ [k]: v }))
  return [
    group(
      'Appearance',
      row('Theme', 'Both are warm and dark', select([['black', 'Soot'], ['grey', 'Walnut']], c.theme, (v) => void save({ theme: v as KitchenConfig['theme'] }))),
      row('Accent colour', 'Used for “needs you”, the main button and keyboard focus', accent),
      row('Interface font', 'Pick one or type an installed font name', fontBox),
      row('Interface font size', 'Scales the sidebar, headers and this window, 12 to 16', size('uiFontSize', 12, 16)),
      row('Pane font size', 'Terminal and log text, 11 to 18', size('paneFontSize', 11, 18)),
      row('Density', 'How tightly the sidebar rows are packed', select([['comfortable', 'Comfortable'], ['compact', 'Compact']], c.density, (v) => void save({ density: v as KitchenConfig['density'] })))
    )
  ]
}

function agents(): HTMLElement[] {
  const list = h('div', 'st-folders')
  // the control that was used is gone after a redraw; without focus inside, Escape would not close Settings
  const redrawn = (): void => {
    draw()
    list.querySelector('input')?.focus()
  }
  const draw = (): void => {
    const rows = cfg!.freeCookProfiles.map((p) => {
      const r = h('div', 'st-folder')
      const rm = h('button', 'btn', 'Remove', { type: 'button', 'aria-label': `Remove ${p}` })
      rm.onclick = () => void save({ freeCookProfiles: cfg!.freeCookProfiles.filter((x) => x !== p) }).then(redrawn)
      r.append(h('span', 'st-path', p), rm)
      return r
    })
    const add = h('div', 'st-folder')
    const inp = h('input', 'field st-grow', '', { type: 'text', placeholder: 'C:\\path\\to\\claude-config-folder', 'aria-label': 'Folder to add' })
    const btn = h('button', 'btn', 'Add', { type: 'button' })
    const go = (): void => {
      const v = inp.value.trim()
      if (v) void save({ freeCookProfiles: [...cfg!.freeCookProfiles, v] }).then(redrawn)
    }
    btn.onclick = go
    // braces here and below: an on* handler that returns false cancels the key or press
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') go()
    }
    add.append(inp, btn)
    list.replaceChildren(...rows, add)
  }
  draw()
  const wrap = h('div', 'st-row st-col')
  const left = h('div', 'st-info')
  left.append(
    h('div', 'st-name', 'Extra Claude config folders'),
    h('div', 'st-desc', 'Sessions run with these CLAUDE_CONFIG_DIR folders are watched too. Restart Kitchen to apply changes here.')
  )
  wrap.append(left, list)
  const cook = row('Bulletin cook', `Checks your requests when a chef stops. ${COOK_SENDS}`, toggle('bulletinCook'))
  const sent = cook.querySelector('.st-desc')!
  sent.id = 'st-cook-sends'
  cook.querySelector('.switch')!.setAttribute('aria-describedby', sent.id)
  const help = row(
    'Helpers start by themselves',
    'When a chef stops and the same command has failed three times, or its session crashed, a helper (Claude Sonnet) reads the session and the folder it works in, and writes the cause and a fix for the head chef. It cannot change files or run anything. What it reads goes to Claude and uses your Claude limits: one helper for a problem, 2 at once, 6 a day. Files named like secrets, such as .env and keys, are closed to it, but a secret inside an ordinary file is not. None works in your home folder. While this is off, only Get help on a problem starts one, and advice of one that had started by itself is not typed.',
    toggle('helpers')
  )
  const does = help.querySelector('.st-desc')!
  does.id = 'st-helpers-do'
  help.querySelector('.switch')!.setAttribute('aria-describedby', does.id)
  void window.wall.bulletinList().then(
    (l) => {
      if (l.cook) sent.append(` Checks today: ${l.cook.checks} of 30.`)
      if (l.helpers) does.append(` Helpers today: ${l.helpers.today} of 6.`)
    },
    () => {} // the count is only extra
  )
  const homeIn = h('input', 'field', '', { type: 'text', placeholder: 'C:\\path\\to\\folder', spellcheck: 'false' })
  homeIn.value = cfg!.homeFolder
  homeIn.onchange = () => void save({ homeFolder: homeIn.value.trim() }).then(() => (homeIn.value = cfg!.homeFolder))
  const wakes = row('Wake-ups in the Everyone room', 'How often agents may wake each other there in one day, 0 to 50. Each one uses a turn. Yours do not count.', num(cfg!.roomWakes, 0, 50, (v) => void save({ roomWakes: v })))
  void window.wall.roomView(0).then(
    (r) => r.error || wakes.querySelector('.st-desc')!.append(` ${usedToday({ ...r, limit: cfg!.roomWakes })}`),
    () => {} // the count is only extra
  )
  return [
    group(
      'Agents',
      wrap,
      row('Folder for home agents', 'Claude asks to trust your home folder every time. Agents you start or continue there work in this folder instead, where one yes is remembered. Empty means the home folder.', homeIn),
      row('Plain-English summaries', "Claude Haiku reads each visible agent's recent log, at most once a minute. It uses your Claude plan, or an API key if one is set.", toggle('summaries')),
      cook,
      help,
      row('Everyone room', 'One room where you and the agents of all your projects write, and all of them can read. While off, nothing is posted or read there and nobody is woken. Stored messages are kept.', toggle('everyoneRoom')),
      wakes
    )
  ]
}

function notifications(): HTMLElement[] {
  const c = cfg!
  const time = (k: 'quietFrom' | 'quietTo'): HTMLInputElement => {
    const i = h('input', 'field', '', { type: 'time', 'aria-label': k === 'quietFrom' ? 'Quiet hours start' : 'Quiet hours end' })
    i.value = c[k]
    i.onchange = () => {
      if (i.value) void save({ [k]: i.value })
    }
    return i
  }
  const quiet = h('div', 'st-inline')
  quiet.append(time('quietFrom'), h('span', 'st-desc', 'to'), time('quietTo'), toggle('quietHours'))
  const quietRow = row('Quiet hours', 'No notifications or taskbar flash in this window', quiet)
  quiet.querySelector('input')!.removeAttribute('aria-labelledby') // the start field keeps its own name, "Quiet hours start"
  quiet.querySelector('.switch')!.setAttribute('aria-labelledby', quietRow.querySelector('.st-name')!.id)
  return [
    group(
      'Notifications',
      row('Notify when an agent needs you', 'A Windows notification, also when an agent you started stops unexpectedly', toggle('notifyNeedsYou')),
      row('Flash the taskbar', 'When the window is not focused', toggle('flashTaskbar')),
      row('Notify when a background job fails', 'For headless sessions, not tied to a project', toggle('notifyBackgroundFail')),
      quietRow
    )
  ]
}

function hooks(): HTMLElement[] {
  const p = h('p', 'st-note', 'Agents you start from Kitchen get hooks passed on their command line (Notification, Stop, UserPromptSubmit, SessionStart). They report status back to this app on this computer only, and are not written to any settings file.')
  const state = h('div', 'st-state', info?.globalHooks ? 'Installed' : 'Not installed')
  return [
    group(
      'Hooks',
      (() => { const r = h('div', 'st-row st-col'); r.append(p); return r })(),
      row('Global hooks', 'Detected in your Claude settings. Kitchen never installs these for you.', state)
    )
  ]
}

function data(): HTMLElement[] {
  return [
    group(
      'Data',
      row('Show my Claude auto-memory', 'Lists the files in your Claude memory folder, read-only. They stay on this computer.', toggle('showAutoMemory'))
    )
  ]
}

function about(): HTMLElement[] {
  const link = h('a', 'st-link', 'github.com/sangyupl/kitchen', { href: 'https://github.com/sangyupl/kitchen', target: '_blank', rel: 'noopener noreferrer' })
  const open = h('button', 'btn', 'Open folder', { type: 'button' })
  open.onclick = () => void window.wall.openDataDir()
  const path = h('div', 'st-inline')
  path.append(h('span', 'st-path', info?.dataDir ?? ''), open)
  return [
    group(
      'About',
      row('Version', 'Kitchen, an unofficial project, not made by Anthropic', h('span', 'st-value', info?.version ?? '')),
      row('Licence', 'Free and open source', h('span', 'st-value', 'MIT')),
      row('Source code', 'Issues and releases', link),
      row('Data folder', 'Settings and to-dos live here. It also keeps every request typed to a head chef, in full, until you delete it on the Bulletin, and the last 2,000 messages of the Everyone room.', path)
    )
  ]
}

/** Add an AI is untested with real accounts: shown only while one is still connected, so that it can be disconnected. */
export const aisShown = (): Promise<boolean> => window.wall.aisState().then((s) => s.google || s.openai || s.openrouter, () => false)

const SECTIONS: [string, () => HTMLElement[]][] = [
  ['Appearance', appearance],
  ['Agents', agents],
  ['Add an AI', aisSection],
  ['Notifications', notifications],
  ['Hooks', hooks],
  ['Data', data],
  ['About', about]
]

/** A Bulletin note is modal: whatever opens next would be stuck behind it. */
export const closeNote = (): void => document.querySelector<HTMLElement>('dialog[open] [data-k="x"]')?.click()

export async function openSettings(section?: string): Promise<void> {
  if (overlay) return
  if (!cfg || !info) {
    const s = await window.wall.getSettings()
    info = s.info
    apply(s.config)
  }
  const ai = await aisShown()
  if (overlay) return // opened meanwhile
  const sections = SECTIONS.filter(([name]) => ai || name !== 'Add an AI')
  closeNote()
  returnFocus = document.activeElement
  const dialog = h('div', 'st-modal', '', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Settings' })
  const nav = h('nav', 'st-nav')
  const body = h('div', 'st-body')
  let cur = 0
  const show = (i: number): void => {
    cur = i
    nav.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-current', String(i === j)))
    body.replaceChildren(...sections[i][1]())
    body.scrollTop = 0
  }
  redraw = () => {
    show(cur)
    if (!dialog.contains(document.activeElement)) nav.querySelectorAll('button')[cur].focus()
  }
  sections.forEach(([name], i) => {
    const b = h('button', 'st-nav-item', name, { type: 'button' })
    b.onclick = () => show(i)
    nav.append(b)
  })
  const close = h('button', 'st-close', '', { type: 'button', 'aria-label': 'Close settings' })
  close.append(icon('x'))
  close.onclick = closeSettings
  dialog.append(h('h2', 'st-title', 'Settings'), close, nav, body)
  overlay = h('div', 'st-overlay')
  overlay.append(dialog)
  overlay.onmousedown = (e) => {
    if (e.target === overlay) closeSettings()
  }
  overlay.onkeydown = (e) => {
    if (e.key === 'Escape') return (e.stopPropagation(), closeSettings())
    if (e.key !== 'Tab') return
    const f = [...dialog.querySelectorAll<HTMLElement>('button, input, select, a[href]')].filter((x) => !(x as HTMLInputElement).disabled && x.offsetParent !== null)
    if (!f.length) return
    const [first, last] = [f[0], f[f.length - 1]]
    if (!dialog.contains(document.activeElement)) (e.preventDefault(), first.focus())
    else if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus())
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus())
  }
  document.body.append(overlay)
  const at = Math.max(0, sections.findIndex(([name]) => name === section))
  show(at)
  nav.querySelectorAll('button')[at].focus()
}

export function closeSettings(): void {
  if (!overlay) return
  overlay.remove()
  overlay = null
  redraw = null
  if (returnFocus instanceof HTMLElement) returnFocus.focus()
  window.dispatchEvent(new Event('settings-closed'))
}
