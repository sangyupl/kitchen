import type { Agent, AgentEvent, Summary, SysLoad } from '../shared/types'
import { summariesOn } from './settings'
import { BACKGROUND, askSurvives } from './grid-layout'
import { feedTerminal, isF6, mountTerminal, focusTerminal, disposeTerminal } from './pane-terminal'
import { appendLog, followLog, unfollowLog } from './pane-log'
import { agentRow, drawSidebar, setFace, setMark } from './left-column'
import { chipEl, updateLooks } from './face'
import { icon, type IconName } from './icons'
import { shortModel, statusParts, STATUS_WORD } from './tree-model'
import { ROLE_NAME, roleOf } from '../shared/kitchen'
import { hot } from '../shared/hot'
import { renderStrip } from './pane-strip'
import { helpersAtWork, lastWork, latestTask, stripText } from './summary-model'
import { classifyUser, fitName } from '../shared/user-text'
import { keepTabs } from './panel-model'

const agents = new Map<string, Agent>()
const eventBuf = new Map<string, AgentEvent[]>() // history for panels not yet drawn
interface Pane {
  el: HTMLElement
  head: HTMLElement
  strip: HTMLElement
  log?: HTMLElement
  foot?: HTMLElement // watch-only panes: where to type to this session
  launched: boolean
  naming?: ReturnType<typeof nameBox>
}
const prompts = new Map<string, string>() // each agent's latest real owner prompt
const summaries = new Map<string, Summary>() // the latest Claude-written strip text per agent
const noCmds = new Set<string>() // watch-only agents whose log the owner hid ("Commands" off)
const taking = new Map<string, { step: '' | 'ask' | 'busy'; why: string }>() // Continue here: where it stands, or why it failed
const panes = new Map<string, Pane>() // one cached host element per agent; those with a tab are in #panels, all but the active one hidden
let tabs: string[] = [] // agents with a tab, in the order they were opened
let active = '' // the one whose panel shows
let lastVisible = '' // the panel id last sent to main
let current = ''
/** The head chef whose plan the Board shows; '' = follow the current project. "See on Board" sets it. */
export const boardPick: { chef: string; tab?: string } = { chef: '' } // tab: the project of what the Board last showed
const lostTerm = new Set<string>() // launched agents whose terminal was disposed
const exitCode = new Map<string, number>()
// panels showing the stop question; `target` = the agent it names, `parent` = that is the parent, `from` = where the focus was
const asking = new Map<string, { timer: ReturnType<typeof setTimeout>; seen: Agent['status']; target: string; parent: boolean; from: Element | null }>()
const listeners: (() => void)[] = []
const $ = (id: string): HTMLElement => document.getElementById(id)!

export const onAgentsChanged = (cb: () => void): (() => void) => {
  listeners.push(cb)
  return () => void listeners.splice(listeners.indexOf(cb) >>> 0, 1)
}
export const getAgents = (): Map<string, Agent> => agents
export const getEvents = (): Map<string, AgentEvent[]> => eventBuf
export const currentTab = (): string => current
export const isOpen = (id: string): boolean => id === active

const btn = (label: string, ic: IconName, fn: () => void): HTMLButtonElement => {
  const b = document.createElement('button')
  b.className = 'ib'
  b.title = label
  b.setAttribute('aria-label', label)
  b.append(icon(ic))
  b.onclick = fn
  return b
}
const span = (cls: string, text: string): HTMLSpanElement => {
  const s = document.createElement('span')
  s.className = cls
  s.textContent = text
  return s
}

/**
 * The text box for a session's name, over the sign or in the panel head. Enter saves; Escape and leaving it do not;
 * an empty name goes back to Claude's. `done` says whether the keyboard was still in it.
 */
export function nameBox(a: Agent, done: (had: boolean) => void): { el: HTMLInputElement; close(): void; lose(): void; stale(now?: Agent): boolean } {
  const el = document.createElement('input')
  el.className = 'name-box'
  el.value = a.title
  el.placeholder = "Empty for Claude's name"
  el.setAttribute('aria-label', 'Name of this session. Enter saves, Escape cancels, empty uses the name from Claude.')
  let open = true
  const close = (): void => {
    if (!open) return
    open = false
    const had = document.activeElement === el
    el.remove()
    done(had)
  }
  const fit = (): void => {
    const [value, caret] = fitName(el.value, el.selectionStart ?? el.value.length)
    if (value !== el.value) (el.value = value, el.setSelectionRange(caret, caret))
  }
  el.oninput = (e) => (e as InputEvent).isComposing || fit()
  el.addEventListener('compositionend', fit)
  const gone = 'Not saved: this session changed'
  // it can no longer be saved: what was typed stays where it is, and the status bar says why
  const lose = (): void => {
    if (!open || el.readOnly) return
    if (el.value === a.title) return close()
    el.readOnly = true
    el.setAttribute('aria-invalid', 'true')
    showError(gone)
  }
  el.onkeydown = (e) => {
    e.stopPropagation() // Escape here must not also close the panel
    if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
    e.preventDefault()
    // unchanged: saving would freeze a name Claude may still improve
    if (e.key === 'Enter' && !el.readOnly && el.value !== a.title)
      window.wall.rename(a.id, a.conversation!, el.value).then(
        (ok) => ok || showError(gone),
        () => showError('The name could not be saved')
      )
    close()
  }
  el.onblur = () => document.activeElement !== el && close() // another window taking the keyboard is not leaving it
  return { el, close, lose, stale: (now) => !now || now.conversation !== a.conversation || (isDead(now) && !isDead(a)) }
}

function editName(id: string): void {
  const p = panes.get(id)
  const a = agents.get(id)
  if (!p || !a?.conversation || p.naming) return
  p.naming = nameBox(a, (had) => {
    p.naming = undefined
    p.head.classList.remove('naming')
    if (had) p.head.querySelector<HTMLElement>('.rename')?.focus()
  })
  p.head.classList.add('naming')
  p.head.querySelector('.name')!.append(p.naming.el)
  p.naming.el.focus()
  p.naming.el.select()
}

export function upsertAgents(list: Agent[]): void {
  // a free cook's update can arrive before its parent: parentId is only looked up at draw time
  // to the owner a chef that waits for its first message is idle; what is for it still waits (main keeps "running")
  for (const a of list) agents.set(a.id, a.fresh && a.status === 'running' ? { ...a, status: 'idle' } : a)
  render()
}

export function addEvents(batch: { id: string; events: AgentEvent[] }[]): void {
  for (const { id, events } of batch) {
    // history is kept for every agent, so a pane opened later (or after eviction) is not blank
    const b = eventBuf.get(id) ?? []
    b.push(...events)
    eventBuf.set(id, b.slice(-300))
    for (const e of events) if (e.kind === 'text' && e.role === 'user' && classifyUser(e.text) === 'user') prompts.set(id, latestTask(prompts.get(id), e.text) ?? '')
    const p = panes.get(id)
    if (p?.log) appendLog(p.log, events)
    if (p) fillStrip(p, id)
  }
}

export function setSummary(id: string, s: Summary): void {
  const reset = !s.doing && !s.now && !s.next // /clear or /resume: nothing of the old conversation stays
  if (reset) (summaries.delete(id), prompts.delete(id), eventBuf.delete(id))
  else if (summariesOn()) summaries.set(id, s)
  const p = panes.get(id)
  if (p) fillStrip(p, id)
}

export function onPtyExit(id: string, code: number): void {
  const a = agents.get(id)
  if (a && (a.status === 'running' || a.status === 'idle' || a.status === 'needs-you')) {
    exitCode.set(id, code)
    upsertAgents([{ ...a, status: code === 0 ? 'done' : 'failed' }])
  }
}

export const feedPty = feedTerminal

/** A continued session's pane ended: the panel is a log again. `why`: Claude closed before it was up. */
export function onWatched(a: Agent, why: string): void {
  if (why) taking.set(a.id, { step: '', why: 'Could not continue. ' + why })
  else taking.delete(a.id)
  upsertAgents([a])
  disposeTerminal(a.id)
  lostTerm.delete(a.id)
  refocus(a.id)
}

// the button or terminal that had the keyboard is gone: back to what can be pressed again
const refocus = (id: string): void => void (document.activeElement === document.body && panes.get(id)?.foot?.querySelector('button')?.focus())

const reason = (e: unknown): string => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')

/** Opens a watched session's panel at its Continue here question. */
export function askContinue(id: string): void {
  if (taking.get(id)?.step !== 'busy') taking.set(id, { step: 'ask', why: '' })
  openAgent(id)
  setTimeout(() => panes.get(id)?.foot?.querySelectorAll('button')[1]?.focus()) // after the panel took the focus
}

async function continueHere(id: string): Promise<void> {
  if (taking.get(id)?.step !== 'ask') return // a second press
  taking.set(id, { step: 'busy', why: '' })
  try {
    const a = await window.wall.resume(id)
    taking.delete(id)
    noCmds.delete(id)
    upsertAgents([a])
    openAgent(id)
  } catch (e) {
    const why = reason(e)
    taking.set(id, { step: '', why: why.includes('File not found') ? 'Claude Code was not found.' : why })
    render()
    refocus(id)
  }
}

// Under a watched session's log. Rebuilt only when what it says changes, so keyboard focus survives updates.
function fillFoot(foot: HTMLElement, a: Agent): void {
  const own = a.kind === 'outside' && !a.parentId && a.tab !== BACKGROUND
  const { step, why } = taking.get(a.id) ?? { step: '', why: '' }
  const sig = own ? `own ${step === '' ? '' : 'ask'} ${why}` : a.parentId ? 'helper' : ''
  if (foot.dataset.sig === sig) return
  foot.dataset.sig = sig
  foot.hidden = !sig
  const say = (text: string, cls = ''): HTMLParagraphElement => {
    const p = document.createElement('p')
    p.className = cls
    p.textContent = text
    return p
  }
  const go = (next: '' | 'ask', focus: number): void => {
    taking.set(a.id, { step: next, why: '' })
    fillFoot(foot, a)
    foot.querySelectorAll('button')[focus]?.focus()
  }
  if (!own) return void foot.replaceChildren(...(sig ? [say('Helpers take messages from their head chef.')] : []))
  if (step === '') {
    foot.replaceChildren(say('This session was not started in Kitchen. Type where it is open, or continue it here.'), word('btn', 'Continue here', () => go('ask', 1)))
    if (why) {
      const failed = say(why, 'foot-why')
      failed.setAttribute('role', 'alert')
      foot.append(failed)
    }
    return
  }
  foot.replaceChildren(
    say('Close it in the other terminal first. Two copies of one session would mix up its history.'),
    // the second half of a double-click is never an answer
    word('btn', 'I closed it, continue here', (e) => e.detail > 1 || void continueHere(a.id)),
    word('btn', 'Cancel', (e) => e.detail > 1 || go('', 0))
  )
}

let errTimer: ReturnType<typeof setTimeout> | undefined
function showError(msg: string, keep = false): void {
  const el = $('error')
  el.textContent = msg
  clearTimeout(errTimer)
  if (!keep) errTimer = setTimeout(() => (el.textContent = ''), 8000)
}

export async function newAgent(): Promise<void> {
  const tab = current && current !== BACKGROUND ? current : 'home'
  let made: Awaited<ReturnType<typeof window.wall.launch>>
  showError('') // a new try: what the last one said is old
  try {
    made = await window.wall.launch({ tab })
  } catch (e) {
    const why = String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']*': /, '')
    if (why.includes('File not found')) showError('Claude Code was not found. Install it, then press New agent again.', true)
    else showError('Could not launch: ' + why)
    return
  }
  if (!made) return
  addLaunched(made.id, made.tab, true)
  openAgent(made.id)
}

/** A placeholder: the real agent appears only once Claude writes its transcript (after the trust prompt). */
export function addLaunched(id: string, tab: string, fresh?: true): void {
  if (!agents.has(id))
    upsertAgents([{ id, kind: 'launched', steerable: true, title: 'new agent', conversation: id, tab, status: 'running', filePath: '', lastActivity: Date.now(), startedAt: Date.now(), fresh }])
}

function tabKeys(): string[] {
  const keys = new Set<string>()
  for (const a of agents.values()) keys.add(a.tab)
  const bg = keys.delete(BACKGROUND)
  const list = [...keys].sort()
  if (!list.length) list.push('home')
  if (bg) list.push(BACKGROUND)
  return list
}

function buildPane(a: Agent): Pane {
  const el = document.createElement('div')
  el.className = 'pane'
  el.setAttribute('role', 'tabpanel')
  const head = document.createElement('div')
  head.className = 'pane-head'
  const strip = document.createElement('div')
  strip.className = 'strip'
  strip.setAttribute('role', 'group')
  strip.setAttribute('aria-label', 'Summary')
  const body = document.createElement('div')
  el.append(head, strip, body)
  // focus left the header (checked after the click settles) or Escape: the question goes away, the agent keeps running
  // a click on a header button is not a click into the pane: the cursor stays where it is
  head.addEventListener('mousedown', (e) => (e.target as Element).closest('button') && (e.preventDefault(), e.stopPropagation()))
  head.addEventListener('focusout', () => setTimeout(() => !head.contains(document.activeElement) && cancelAsk(a.id)))
  head.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && asking.has(a.id)) (e.stopPropagation(), cancelAsk(a.id))
  })
  const launched = a.kind === 'launched'
  if (launched) {
    body.className = 'pane-term'
    el.addEventListener('mousedown', (e) => {
      if ((e.target as Element).closest('.name-box')) return
      // a click on the header or the summary would otherwise move focus off the terminal
      if ((head.contains(e.target as Node) && !(e.target as Element).closest('button')) || strip.contains(e.target as Node)) e.preventDefault()
      focusTerminal(a.id)
    })
    // the way out by keyboard: Tab belongs to Claude. Taken before xterm sees it, which would wait for a key-up that lands elsewhere
    el.addEventListener('keydown', (e) => {
      if (!isF6(e)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      if (!body.contains(e.target as Node)) focusTerminal(a.id)
      else tabEls.get(a.id)?.b.focus()
    }, true)
    queueMicrotask(() => {
      mountTerminal(a.id, body)
      nameTerminal(el, agents.get(a.id)?.title ?? a.title)
      if (lostTerm.delete(a.id)) feedTerminal(a.id, '\x1b[90m(earlier output not kept)\x1b[0m\r\n')
    })
    return { el, head, strip, launched }
  }
  body.className = 'pane-log'
  el.tabIndex = -1 // focus rests on the panel after a click in it, so Escape gets here
  el.addEventListener('keydown', (e) => {
    if (isF6(e) && !e.repeat) (e.preventDefault(), tabEls.get(a.id)?.b.focus())
    if (e.key === 'Escape') closePanel(a.id) // a launched agent's Escape belongs to its terminal
  })
  const foot = document.createElement('div')
  foot.className = 'pane-foot'
  foot.addEventListener('keydown', (e) => {
    // Escape takes the question back, and only that
    if (e.key === 'Escape' && taking.get(a.id)?.step === 'ask') (e.stopPropagation(), foot.querySelectorAll('button')[1]?.click())
  })
  el.append(foot)
  followLog(body)
  body.tabIndex = 0 // focus from a click in the log stays on what scrolls, so PageUp and the arrows work
  body.setAttribute('role', 'region') // not "log": that would read out every new line
  body.setAttribute('aria-label', 'Agent log')
  const buf = eventBuf.get(a.id)
  if (buf) appendLog(body, buf)
  return { el, head, strip, log: body, foot, launched }
}

// styles.css places these on a grid; the order here is the Tab order
type Part = 'face' | 'name' | 'chip' | 'role' | 'mark' | 'r' | 'cmd' | 'acts' | 'ask'
function headParts(head: HTMLElement): Record<Part, HTMLElement> {
  if (!head.firstChild) {
    const low = span('low', '') // the buttons under the name, against the right edge
    low.append(span('cmd', ''), span('acts', ''))
    head.append(...['face', 'name', 'chip', 'role', 'st', 'r'].map((c) => span(c, '')), low, span('askbar', ''))
  }
  const [face, name, chip, role, mark, r, low, ask] = Array.from(head.children) as HTMLElement[]
  const [cmd, acts] = Array.from(low.children) as HTMLElement[]
  return { face, name, chip, role, mark, r, cmd, acts, ask }
}

export const summaryOf = (a: Agent): Summary =>
  stripText(a, lastWork(eventBuf.get(a.id)), prompts.get(a.id), summariesOn() ? summaries.get(a.id) : undefined, Date.now(), a.status === 'idle' ? helpersAtWork(a, agents.values()) : 0)

// xterm names every terminal "Terminal input"; say whose it is
const nameTerminal = (el: HTMLElement, title: string): void => el.querySelector('.pane-term textarea')?.setAttribute('aria-label', `Terminal for ${title}. F6 moves to its tab and back.`)

function fillStrip(p: Pane, id: string): void {
  const a = agents.get(id)
  if (a) renderStrip(p.strip, summaryOf(a), a.status === 'needs-you')
}

const isDead = (a: Agent): boolean => a.status === 'done' || a.status === 'failed'

function cancelAsk(id: string): void {
  const q = asking.get(id)
  if (!q) return
  clearTimeout(q.timer)
  asking.delete(id)
  const p = panes.get(id)
  const a = agents.get(id)
  if (!p || !a) return
  const held = !!p.head.querySelector('.askbar')?.contains(document.activeElement)
  fillHead(p.head, a)
  // back to the button that asked, else the tab
  if (held) (q.from instanceof HTMLElement && q.from.isConnected && p.head.contains(q.from) ? q.from : tabEls.get(id)?.b)?.focus()
}

// Stopping always asks: this agent, or (with `parent`) the whole session above a helper.
function askStop(id: string, parent = false): void {
  const a = agents.get(id)
  const p = panes.get(id)
  const target = parent ? agents.get(a?.parentId ?? '') : a
  if (!a || !p || target?.kind !== 'launched' || isDead(target)) return
  clearTimeout(asking.get(id)?.timer)
  const from = document.activeElement
  asking.set(id, { timer: setTimeout(() => cancelAsk(id), 5000), seen: target.status, target: target.id, parent, from })
  fillHead(p.head, a)
  if (p.head.contains(from)) p.head.querySelector<HTMLElement>('.askbar [aria-label="Keep running"]')?.focus()
}

/** How many live helpers go down with `id`. */
function cooksUnder(id: string): number {
  let n = 0
  for (const a of agents.values()) {
    const seen = new Set<string>()
    for (let p = a.parentId; p && !seen.has(p) && !isDead(a); p = agents.get(p)?.parentId) {
      if (p === id) n++
      seen.add(p)
    }
  }
  return n
}

function word(cls: string, label: string, fn: (e: MouseEvent) => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.className = cls
  b.textContent = label
  b.setAttribute('aria-label', label)
  b.onclick = fn
  return b
}

// The question lies over the summary strip, so the terminal below never changes size.
function fillAsk(host: HTMLElement, a: Agent): void {
  const q = asking.get(a.id)
  if (!q) return void host.replaceChildren()
  const target = agents.get(q.target)!
  if (!host.firstChild)
    host.append(
      span('ask', ''),
      word('btn danger', 'Stop', (e) => {
        if (e.detail > 1) return // the second half of a double-click is never an answer
        const stop = asking.get(a.id)?.target
        cancelAsk(a.id)
        if (stop) window.wall.stop(stop)
      }),
      word('btn', 'Keep running', () => cancelAsk(a.id))
    )
  const n = cooksUnder(target.id)
  const cooks = n ? ` Its ${n} ${n === 1 ? 'cook stops' : 'cooks stop'} too.` : ''
  const ask = host.firstChild as HTMLElement
  const sig = (q.parent ? target.title : '') + '\n' + cooks
  if (ask.dataset.sig === sig) return
  ask.dataset.sig = sig
  if (!q.parent) return void (ask.textContent = 'Stop this agent?' + cooks)
  // a long name is cut on its own line, so the cook count always shows
  const who = span('ask-q', '')
  who.append('Stop ', span('ask-name', target.title), '?')
  ask.replaceChildren(who, cooks)
}

// Closing hides the panel only; the agent keeps running. Focus that was in the panels goes to the next tab, never into its terminal.
function closePanel(id: string): void {
  cancelAsk(id)
  if (taking.get(id)?.step === 'ask') taking.delete(id)
  const had = $('panels').contains(document.activeElement)
  ;({ tabs, active } = keepTabs(tabs, active, (t) => t !== id))
  render()
  if (had && !$('panels').contains(document.activeElement)) (tabEls.get(active)?.b ?? agentRow(id) ?? $('groups').querySelector<HTMLElement>('.arow'))?.focus()
}

/** Ctrl+W: as the tab's Close. */
export const closeActive = (): void => void (active && closePanel(active))

const tabEls = new Map<string, { el: HTMLElement; b: HTMLButtonElement; x: HTMLButtonElement }>()
const tabBar = document.createElement('div')
tabBar.className = 'ptabs'
tabBar.setAttribute('role', 'tablist')
tabBar.setAttribute('aria-label', 'Open agents')
tabBar.addEventListener('mousedown', (e) => e.preventDefault()) // closing another tab leaves the cursor in the terminal
tabBar.addEventListener('keydown', (e) => {
  if ((e.target as Element).getAttribute('role') !== 'tab') return
  const at = tabs.indexOf(active)
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[e.key]
  if (isF6(e) && !e.repeat) (e.preventDefault(), enter(active))
  else if (to !== undefined) (e.preventDefault(), showTab(tabs.at(to % tabs.length)!), tabEls.get(active)?.b.focus())
})

function showTab(id: string): void {
  if (id !== active) cancelAsk(active) // a question left behind is not answered later by mistake
  active = id
  render()
  tabEls.get(id)?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** The keyboard goes into the panel: its terminal, or the panel itself of an agent that is only watched. */
const enter = (id: string): void => (agents.get(id)?.kind === 'launched' ? focusTerminal(id) : panes.get(id)?.el.focus({ preventScroll: true }))

// Changed in place, so a click or the focus never lands on a tab that was just replaced.
function drawTabs(): void {
  for (const [id, t] of tabEls) if (!tabs.includes(id)) (t.el.remove(), tabEls.delete(id))
  for (const id of tabs) {
    const a = agents.get(id)!
    let t = tabEls.get(id)
    if (!t) {
      const el = document.createElement('div')
      const b = document.createElement('button')
      b.setAttribute('role', 'tab')
      b.append(span('face', ''), span('nm', ''), span('st', ''))
      b.onclick = () => openAgent(id)
      tabEls.set(id, (t = { el, b, x: btn('', 'x', () => closePanel(id)) }))
      el.append(b, t.x)
      tabBar.append(el)
    }
    const on = id === active
    const [face, nm, mark] = Array.from(t.b.children) as HTMLElement[]
    setFace(face, a)
    if (nm.textContent !== a.title) nm.textContent = t.b.title = a.title
    setMark(mark, a.status)
    t.el.className = `ptab${on ? ' on' : ''}${a.status === 'needs-you' ? ' asks' : ''}`
    t.b.setAttribute('aria-selected', String(on))
    t.b.setAttribute('aria-label', `${a.title}, ${STATUS_WORD[a.status].toLowerCase()}`)
    t.b.tabIndex = t.x.tabIndex = on ? 0 : -1
    t.x.title = 'Close. The agent keeps running'
    t.x.setAttribute('aria-label', `Close ${a.title}`)
  }
}

// Hiding the log keeps its element (and its scroll state); the strip rows wrap to use the room.
function commandsButton(id: string): HTMLButtonElement {
  const b = document.createElement('button')
  b.className = 'cmd-toggle'
  b.textContent = 'Commands'
  b.title = 'Show the commands this agent runs'
  b.setAttribute('aria-label', 'Commands')
  b.setAttribute('aria-pressed', 'true')
  b.onclick = () => {
    if (!noCmds.delete(id)) noCmds.add(id)
    const p = panes.get(id)
    if (p) fillHead(p.head, agents.get(id)!)
  }
  return b
}

// The only part that moves every second: the status text. Nothing else is touched, so typing and focus are unaffected.
function fillLive(h: ReturnType<typeof headParts>, a: Agent): void {
  const [word, time] = statusParts(a, exitCode.get(a.id), Date.now())
  if (!h.r.firstChild) h.r.append(span('rw', ''), span('rt', '')) // the word is hidden first in a narrow pane; the time stays
  const [w, t] = h.r.children
  const ws = time ? word + ' · ' : word
  if (w.textContent !== ws) w.textContent = ws
  if (t.textContent !== time) t.textContent = time
}

// Updates text in place; the Interrupt/Stop buttons are only rebuilt when the set changes, so keyboard focus survives.
function fillHead(head: HTMLElement, a: Agent): void {
  const h = headParts(head)
  const parent = a.parentId ? agents.get(a.parentId) : undefined
  const title = a.parentId ? 'Subagent of ' + (parent?.title ?? a.parentId.slice(0, 8)) : ''
  if (head.title !== title) head.title = title
  const role = [ROLE_NAME[roleOf(a, !a.parentId)], shortModel(a.model)].filter(Boolean).join(', ')
  if (h.role.textContent !== role) h.role.textContent = role
  setFace(h.face, a, 48).classList.add('face')
  const chip = chipEl(a)
  chip.classList.add('co')
  if (!chip.isEqualNode(h.chip)) h.chip.replaceWith(chip)
  setMark(h.mark, a.tab === BACKGROUND && a.status !== 'failed' ? 'idle' : a.status)
  if (!h.name.firstChild) {
    const edit = btn('Rename this session', 'pencil', () => editName(a.id))
    edit.classList.add('rename')
    h.name.append(span('nm', ''), edit)
  }
  const [nm, edit] = Array.from(h.name.children) as HTMLElement[]
  if (nm.textContent !== a.title) (nm.textContent = a.title, nm.title = a.title)
  edit.hidden = !a.conversation // head chefs only
  const naming = panes.get(a.id)?.naming
  if (naming?.stale(a)) naming.lose()
  const rc = 'r s-' + a.status
  if (h.r.className !== rc) h.r.className = rc
  fillLive(h, a)
  if (a.kind !== 'launched' && !h.cmd.firstChild) h.cmd.append(commandsButton(a.id)) // watch-only panes only
  const on = !noCmds.has(a.id)
  const toggle = h.cmd.firstElementChild
  if (toggle && toggle.getAttribute('aria-pressed') !== String(on)) toggle.setAttribute('aria-pressed', String(on))
  const pane = panes.get(a.id)
  pane?.el.classList.toggle('no-cmds', !on)
  if (pane && on) pane.strip.removeAttribute('tabindex') // only a scrolling strip (Commands off) is reachable by keyboard
  else if (pane) pane.strip.tabIndex = 0
  if (on && pane?.strip === document.activeElement) h.cmd.querySelector('button')?.focus() // focus must not stay on what can no longer take it
  const dead = isDead(a) // a dead pty never shows Interrupt/Stop
  const q = asking.get(a.id)
  const target = q && agents.get(q.target)
  // a parent that changed ends the question: it must not come to name another agent
  if (q && (!target || (q.parent && a.parentId !== q.target) || !askSurvives(q.seen, target))) {
    // fillHead runs on every update: this is the transition, not the state
    clearTimeout(q.timer)
    asking.delete(a.id)
    if (h.ask.parentElement!.contains(document.activeElement)) tabEls.get(a.id)?.b.focus()
  } else if (q) q.seen = target!.status
  head.classList.toggle('asking', asking.has(a.id))
  fillAsk(h.ask, a)
  const stop = dead ? '' : a.kind === 'launched' ? 'own' : parent?.kind === 'launched' && !isDead(parent) ? 'stop' : ''
  const sig = `${stop} ${parent?.id ?? ''}`
  if (h.acts.dataset.sig !== sig) {
    h.acts.dataset.sig = sig
    h.acts.replaceChildren()
    // right-aligned, Go to parent last: it stays where it is when Stop parent comes or goes
    if (stop === 'own') h.acts.append(btn('Interrupt', 'interrupt', () => window.wall.interrupt(a.id)), btn('Stop', 'stop', () => askStop(a.id)))
    else if (stop) h.acts.append(btn('Stop parent', 'stop', () => askStop(a.id, true)))
    if (parent) h.acts.append(btn('Go to parent', 'arrow', () => openAgent(parent.id)))
  }
}

export function openAgent(id: string): void {
  document.dispatchEvent(new CustomEvent('show-cook', { detail: id })) // the kitchen brings its cook into view
  const a = agents.get(id)
  if (!a) return
  if (!tabs.includes(id)) tabs.push(id)
  current = a.tab
  showTab(id)
  queueMicrotask(() => enter(id)) // after a new panel's terminal is mounted
}

/** Board view for one head chef's plan or one project's shared tasks (its entry in the picker), from "See on Board". */
export function showBoard(lead: string): void {
  boardPick.chef = lead
  current = boardPick.tab = agents.get(lead)?.tab ?? current
  render()
  document.querySelector<HTMLElement>('#toolbar [data-view="board"]')!.click()
}

// the clock in the headers move on without any new agent data; the strips only need 30 s
let ticks = 0
setInterval(() => {
  if (document.hidden) return
  const strips = ++ticks % 30 === 0
  for (const [id, p] of panes) {
    const a = agents.get(id)
    if (a) (fillLive(headParts(p.head), a), strips && fillStrip(p, id))
  }
}, 1000)

const cpuSamples: number[] = []
export function showSys(s: SysLoad): void {
  cpuSamples.push(s.cpu)
  cpuSamples.splice(0, cpuSamples.length - 5)
  $('cpu').textContent = `CPU ${s.cpu}%`
  $('cpu').classList.toggle('hot', hot(cpuSamples))
  $('ram').textContent = `RAM ${s.ram}%`
  $('sys').hidden = false
}

export function render(): void {
  const keys = tabKeys()
  if (!keys.includes(current)) current = keys[0]
  const all = [...agents.values()]
  updateLooks(all)
  ;({ tabs, active } = keepTabs(tabs, active, (id) => agents.has(id)))
  drawTabs()
  const els = tabs.flatMap((id) => {
    const a = agents.get(id)!
    let p = panes.get(id)
    if (p && p.launched !== (a.kind === 'launched')) (p.el.remove(), p.log && unfollowLog(p.log), panes.delete(id), (p = undefined)) // watch-only pane became launched
    if (!p && id !== active) return [] // built when its tab is opened: a terminal has to be mounted where it has a size
    if (!p) (p = buildPane(a)), panes.set(id, p)
    fillHead(p.head, a)
    fillStrip(p, id)
    if (p.foot) fillFoot(p.foot, a)
    nameTerminal(p.el, a.title)
    p.el.setAttribute('aria-label', a.title)
    p.el.classList.toggle('ring', a.status === 'needs-you')
    p.el.hidden = id !== active
    return p.el
  })
  const col = $('panels')
  col.hidden = !els.length
  if (!tabBar.isConnected) col.append(tabBar)
  // one by one: moving a panel that stays would take the focus from it
  for (const e of [...col.children]) if (e !== tabBar && !els.includes(e as HTMLElement)) e.remove()
  for (const e of els) if (e.parentNode !== col) col.append(e)
  // a closed panel keeps its host (and terminal) while its agent lives; a finished or gone agent lets go of both
  for (const [id, p] of panes) {
    if (tabs.includes(id)) continue
    const a = agents.get(id)
    if (p.launched && a && !isDead(a)) continue
    p.el.remove()
    if (p.log) unfollowLog(p.log)
    panes.delete(id)
    if (p.launched) (disposeTerminal(id), lostTerm.add(id))
    if (!a) eventBuf.delete(id)
  }
  for (const id of [...prompts.keys(), ...noCmds, ...summaries.keys()]) if (!agents.has(id) || (isDead(agents.get(id)!) && !panes.has(id))) (prompts.delete(id), noCmds.delete(id), summaries.delete(id))
  if (!summariesOn()) summaries.clear()
  if (active !== lastVisible) (lastVisible = active, window.wall.setVisible(active ? [active] : []))
  drawSidebar(all, active ? [active] : [], openAgent, showBoard)
  for (const cb of listeners) cb()
}
