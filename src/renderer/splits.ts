import type { Layout, LayoutPatch } from '../shared/types'
import { MAIN_MIN, PANELS_LEAST, PANELS_MIN, SECTION_MIN, SIDEBAR_MAX, SIDEBAR_MIN, STEP } from '../shared/layout-limits'
import { holdRefit } from './pane-terminal'
import { clamp, fitHeight, maxSection } from './splitter-model'

const $ = (id: string): HTMLElement => document.getElementById(id)!
let layout: Layout = { secs: {}, grid: {} }

// ---- saving: small patches, merged and sent after the owner stops moving things ----
let pending: LayoutPatch = {}
let timer: ReturnType<typeof setTimeout> | undefined
function persist(p: LayoutPatch): void {
  pending = { ...pending, ...p, secs: { ...pending.secs, ...p.secs } }
  clearTimeout(timer)
  timer = setTimeout(flush, 300)
}
function flush(): void {
  clearTimeout(timer)
  if (!Object.keys(pending).length) return
  const send = pending
  pending = {}
  void window.wall.setLayout(send).catch(() => {})
}
window.addEventListener('beforeunload', flush)

// ---- one splitter: drag, arrow keys, double-click ----
interface Range { value: number; min: number; max: number }
interface Cfg {
  axis: 'x' | 'y'
  dir?: -1 // the sized part lies below the splitter: dragging up makes it bigger
  label: string
  range: () => Range
  move: (px: number) => void // live: CSS variables only
  commit: () => void // after release / key: save
  reset: () => void
  begin?: () => void // drag start: cache sizes so moves read no layout
  done?: () => void
}
const ariaFns = new WeakMap<HTMLElement, () => void>()
let endDrag: (() => void) | null = null // the drag in progress, if any
const dragging = (): boolean => document.body.classList.contains('dragging')
function attach(el: HTMLElement, c: Cfg): void {
  el.tabIndex = 0
  el.setAttribute('role', 'separator')
  el.setAttribute('aria-orientation', c.axis === 'x' ? 'vertical' : 'horizontal')
  el.setAttribute('aria-label', c.label)
  const aria = (): void => {
    const r = c.range()
    el.setAttribute('aria-valuenow', String(Math.round(r.value)))
    el.setAttribute('aria-valuemin', String(Math.round(r.min)))
    el.setAttribute('aria-valuemax', String(Math.round(Math.max(r.min, r.max))))
  }
  ariaFns.set(el, aria)
  aria()
  el.addEventListener('focus', aria)
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || endDrag) return
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    c.begin?.()
    const r0 = c.range()
    const at = (ev: PointerEvent): number => (c.axis === 'x' ? ev.clientX : ev.clientY)
    const start = at(e)
    el.classList.add('on')
    document.body.classList.add('dragging', c.axis === 'x' ? 'dx' : 'dy')
    holdRefit(true) // xterm refits once, on release
    const mv = (ev: PointerEvent): void => c.move(clamp(r0.value + (at(ev) - start) * (c.dir ?? 1), r0.min, r0.max))
    // idempotent: pointer up / cancel / lost capture (element removed) / blur / Escape all end the drag
    const end = (): void => {
      if (endDrag !== end) return
      endDrag = null
      el.removeEventListener('pointermove', mv)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
      el.removeEventListener('lostpointercapture', end)
      window.removeEventListener('blur', end)
      window.removeEventListener('keydown', esc, true)
      el.classList.remove('on')
      document.body.classList.remove('dragging', 'dx', 'dy')
      c.commit()
      c.done?.()
      holdRefit(false)
      refreshAria()
    }
    const esc = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return
      ev.stopPropagation()
      end()
    }
    endDrag = end
    el.addEventListener('pointermove', mv)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
    el.addEventListener('lostpointercapture', end)
    window.addEventListener('blur', end)
    window.addEventListener('keydown', esc, true)
  })
  el.addEventListener('keydown', (e) => {
    const keys: Record<string, number> = c.axis === 'x' ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 }
    const d = keys[e.key]
    if (!d || endDrag) return
    e.preventDefault()
    const r = c.range()
    const to = clamp(r.value + d * (c.dir ?? 1) * STEP, r.min, r.max)
    if (to === r.value) return // at a limit: a narrow window must not overwrite the chosen width
    holdRefit(true)
    c.move(to)
    c.commit()
    holdRefit(false)
    refreshAria()
  })
  el.addEventListener('dblclick', () => {
    holdRefit(true)
    c.reset()
    holdRefit(false)
    refreshAria()
  })
}
const refreshAria = (): void => {
  for (const el of [$('split-sb'), $('split-panels'), $('split-todos')]) ariaFns.get(el as HTMLElement)?.()
}

// ---- sidebar width ----
const left = $('left')
const sidebarMax = (): number => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, window.innerWidth - 320))
attach($('split-sb'), {
  axis: 'x',
  label: 'Resize sidebar',
  range: () => ({ value: left.offsetWidth, min: SIDEBAR_MIN, max: sidebarMax() }),
  move: (v) => left.style.setProperty('--sb-w', v + 'px'),
  commit: () => persist({ sidebar: Math.round(left.offsetWidth) }),
  reset: () => (left.style.removeProperty('--sb-w'), persist({ sidebar: null }))
})

// ---- agent panel width: all open panels share it; CSS shrinks it in a small window ----
const panels = $('panels')
const setPanelsWidth = (w: number | undefined): void => {
  if (w) panels.style.setProperty('--pn-w', w + 'px')
  else panels.style.removeProperty('--pn-w')
}
attach($('split-panels'), {
  axis: 'x',
  dir: -1,
  label: 'Resize agent panels',
  range: () => {
    const room = Math.max(PANELS_LEAST, $('wall').clientWidth - MAIN_MIN)
    return { value: panels.offsetWidth, min: Math.min(PANELS_MIN, room), max: room }
  },
  move: setPanelsWidth,
  // the width asked for, not the one shown: a click in a small window must not forget it
  commit: () => {
    const w = parseFloat(panels.style.getPropertyValue('--pn-w'))
    if (w) persist({ panels: Math.round(w) })
  },
  reset: () => (setPanelsWidth(undefined), persist({ panels: null }))
})

// ---- the splitter above Your to-dos sets that section's height; Agents takes the rest ----
const todoSec = $('left-todos')
const needSec = $('left-needs')
let todoWant: number | undefined // the height the owner chose; shown smaller while the column has no room for it
// Splitters take no layout space (4 px tall, -2 px margins), so the column is: Needs you + Agents + Your to-dos + footer.
const room = (): number => left.clientHeight - $('left-foot').offsetHeight
const setTodoHeight = (h: number | undefined): void => {
  todoSec.style.height = h ? h + 'px' : ''
  todoSec.classList.toggle('sized', !!h)
}
attach($('split-todos'), {
  axis: 'y',
  dir: -1,
  label: 'Resize your to-dos',
  range: () => ({ value: todoSec.offsetHeight, min: SECTION_MIN, max: maxSection(room(), needSec.offsetHeight) }),
  move: setTodoHeight,
  commit: () => persist({ secs: { todos: (todoWant = Math.round(todoSec.offsetHeight)) } }),
  reset: () => (setTodoHeight((todoWant = undefined)), persist({ secs: { todos: null } }))
})
// Fitted again whenever the column or Needs you changes size, so Agents and the footer never get squeezed.
function fitTodos(): void {
  if (!dragging() && todoWant) setTodoHeight(fitHeight(todoWant, room(), needSec.offsetHeight))
}
const sizes = new ResizeObserver(() => (fitTodos(), refreshAria()))
sizes.observe(left)
sizes.observe(needSec)

window.addEventListener('resize', () => {
  if (left.offsetWidth > sidebarMax()) left.style.setProperty('--sb-w', sidebarMax() + 'px')
})

// ---- restore ----
export async function initLayout(): Promise<void> {
  try {
    layout = await window.wall.getLayout()
  } catch {
    return // defaults
  }
  if (layout.sidebar) left.style.setProperty('--sb-w', clamp(layout.sidebar, SIDEBAR_MIN, sidebarMax()) + 'px')
  setPanelsWidth(layout.panels)
  todoWant = layout.secs.todos
  fitTodos()
  refreshAria()
}
