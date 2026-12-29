import { registerView } from './map'
import { getAgents, getEvents, isOpen, onAgentsChanged, openAgent } from './panels'
import { cellOf, mapNodes, messageLinks, type MapNode } from './map-model'
import { ROLE_NAME } from '../shared/kitchen'
import type { Agent } from '../shared/types'
import { chipEl } from './face'
import { setFace, setMark } from './left-column'
import { projectName, shortModel, STATUS_WORD } from './tree-model'
import { zoomAt, type Cam } from './camera'
import { icon, type IconName } from './icons'

// Depth goes across and leaves go down: every line runs in the empty strip between columns or between rows, never over a name.
const COL = 300
const ROW = 76
const NODE_W = 230
const NODE_H = 56
const GUTTER = 14 // from a node to the dashed message line beside it
const BELOW = 10 // a message line leaves and arrives this far under the solid one
const PAD = 24
const BRIGHT_MS = 10_000
const SVG = 'http://www.w3.org/2000/svg'

interface Node { b: HTMLButtonElement; face: HTMLElement; name: HTMLElement; mark: HTMLElement; chip: HTMLElement; role: HTMLElement }

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}

registerView('graph', (host) => {
  const box = make('div', 'g-graph')
  const plane = make('div', 'g-plane')
  const lines = document.createElementNS(SVG, 'svg')
  lines.setAttribute('class', 'g-lines')
  lines.setAttribute('aria-hidden', 'true')
  const labels = make('div')
  const layer = make('div')
  plane.append(lines, labels, layer)
  const empty = make('p', 'g-empty', 'No agents yet. Start one and it appears here.')
  const zoomer = (label: string, ic: IconName, by: number): HTMLButtonElement => {
    const b = make('button', 'ib')
    b.title = label
    b.setAttribute('aria-label', label)
    b.append(icon(ic))
    b.onclick = () => zoom(box.clientWidth / 2, box.clientHeight / 2, by)
    return b
  }
  const fitBtn = make('button', 'btn plain', 'Fit')
  fitBtn.title = 'Fit to screen'
  fitBtn.onclick = () => {
    view = 'all'
    refit()
  }
  const bar = make('div', 'k-zoom')
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', 'Zoom')
  bar.append(zoomer('Zoom out', 'minus', 0.8), zoomer('Zoom in', 'plus', 1.25), fitBtn)
  const key = make('div', 'g-key') // says what the two kinds of line mean
  key.append(make('span', 'by', 'Started by'), make('span', 'sent', 'Sent a message'))
  key.hidden = true
  box.append(plane, empty, key, bar)
  host.append(box)

  const rows = new Map<string, Node>()
  let cam: Cam = { x: 0, y: 0, k: 1 }
  let bounds = { w: 0, h: 0 }
  // 'auto' frames readably, 'all' is the Fit button, 'own' = the owner zoomed or dragged: leave the view alone
  let view: 'auto' | 'all' | 'own' = 'auto'

  const apply = (): void => {
    plane.style.transform = `translate(${Math.round(cam.x)}px, ${Math.round(cam.y)}px) scale(${cam.k})`
    // portraits are 24 px art: shown at 1x, 2x, 3x whatever the zoom is, and left out where a row is lower than 24 px
    plane.style.setProperty('--face', String(Math.max(1, Math.floor(2 * cam.k + 0.001)) / (2 * cam.k)))
    plane.classList.toggle('tiny', ROW * cam.k < 24)
  }
  const refit = (): void => {
    const w = box.clientWidth, h = box.clientHeight - (view === 'all' ? bar.offsetHeight + PAD : 0) // Fit keeps clear of the buttons
    const room = Math.min(1, (w - 2 * PAD) / bounds.w, (h - 2 * PAD) / bounds.h)
    const k = Math.max(view === 'all' ? 0.1 : 0.75, room) // by itself, never too small to read: a tall graph starts at its top instead
    // the plane starts at (-2 gutters, -one row) for the first project's name
    const x = Math.max(PAD, (w - bounds.w * k) / 2), y = Math.max(PAD, (h - bounds.h * k) / 2)
    cam = { x: x + 2 * GUTTER * k, y: y + ROW * k, k }
    apply()
  }
  const zoom = (x: number, y: number, by: number): void => {
    view = 'own'
    cam = zoomAt(cam, x, y, by)
    apply()
  }

  const build = (id: string): Node => {
    const n: Node = {
      b: make('button', 'g-node'), face: make('span'), name: make('span', 'nm'), mark: make('span', 'st'), chip: make('span'), role: make('span', 'nm')
    }
    const top = make('span', 'g-top'), sub = make('span', 'g-sub'), text = make('span', 'g-text')
    top.append(n.name, n.mark)
    sub.append(n.chip, n.role)
    text.append(top, sub)
    n.b.append(n.face, text)
    n.b.onclick = (e) => {
      if (!(moved && e.detail)) openAgent(id) // not the end of a drag
    }
    n.b.onfocus = () => {
      if (!n.b.matches(':focus-visible')) return
      const r = n.b.getBoundingClientRect(), v = box.getBoundingClientRect()
      if (r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom) return
      cam = { ...cam, x: cam.x + v.left + v.width / 2 - (r.left + r.width / 2), y: cam.y + v.top + v.height / 2 - (r.top + r.height / 2) }
      view = 'own'
      apply()
    }
    return n
  }

  const fill = (r: Node, a: Agent, n: MapNode, x: number, y: number): void => {
    r.face = setFace(r.face, a, 48)
    const chip = chipEl(a)
    if (!chip.isEqualNode(r.chip)) (r.chip.replaceWith(chip), (r.chip = chip))
    const role = [ROLE_NAME[n.role], shortModel(a.model)].filter(Boolean).join(', ')
    if (r.name.textContent !== a.title) r.name.textContent = a.title
    if (r.role.textContent !== role) r.role.textContent = role
    setMark(r.mark, a.status)
    const label = `${a.title}, ${role}, ${STATUS_WORD[a.status].toLowerCase()}`
    if (r.b.getAttribute('aria-label') !== label) (r.b.setAttribute('aria-label', label), (r.b.title = a.title))
    r.b.classList.toggle('needs', a.status === 'needs-you')
    if (isOpen(a.id)) r.b.setAttribute('aria-current', 'true')
    else r.b.removeAttribute('aria-current')
    Object.assign(r.b.style, { left: `${x}px`, top: `${y}px`, opacity: String(Math.max(0.75, n.fade)) }) // fainter than this, the small text drops under 4.5:1
  }

  let drawn = '' // the names and lines on screen
  let links: ReturnType<typeof messageLinks> = []
  let heard = '' // what `links` was read from: the history is only read again when there is more of it
  const draw = (): void => {
    const agents = getAgents()
    const now = Date.now()
    const nodes = mapNodes([...agents.values()], now)
    const at = new Map(nodes.map((n) => [n.agent.id, { x: cellOf(n).col * COL, y: cellOf(n).row * ROW }]))
    const seen = new Set<string>()
    let last: Element | undefined
    for (const n of nodes) {
      const id = n.agent.id
      let r = rows.get(id)
      if (!r) rows.set(id, (r = build(id)))
      const p = at.get(id)!
      fill(r, n.agent, n, p.x, p.y)
      seen.add(id)
      // only a new button is put in: moving one that is there would take its focus away
      if (!r.b.isConnected) last ? last.after(r.b) : layer.prepend(r.b)
      last = r.b
    }
    for (const [id, r] of rows) {
      if (seen.has(id)) continue
      const held = r.b === document.activeElement
      const [x, y] = [r.b.offsetLeft, r.b.offsetTop]
      r.b.remove()
      rows.delete(id)
      // the focus moves to the nearest node that stays
      if (held) {
        const far = (b: HTMLElement): number => Math.hypot(b.offsetLeft - x, b.offsetTop - y)
        const near = [...seen].map((s) => rows.get(s)!.b).sort((a, b) => far(a) - far(b))[0]
        ;(near ?? document.querySelector<HTMLElement>('[data-mode="graph"]'))?.focus()
      }
    }

    // each project's name on the free row above its session
    const names = nodes.filter((n) => n.depth === 0).map((root) => ({
      text: projectName(root.agent.tab),
      top: Math.min(...nodes.filter((n) => n.rootId === root.rootId).map((n) => at.get(n.agent.id)!.y)) - ROW / 2
    }))
    const paths: [d: string, cls: string][] = []
    const mid = NODE_H / 2
    for (const n of nodes) {
      const c = at.get(n.agent.id)!
      const p = n.agent.parentId ? at.get(n.agent.parentId) : undefined
      if (p) paths.push([`M${p.x + NODE_W} ${p.y + mid}H${p.x + (NODE_W + COL) / 2}V${c.y + mid}H${c.x}`, ''])
    }
    const events = getEvents()
    const news = `${agents.size} ${[...events.values()].map((b) => b[b.length - 1]?.ts)}`
    if (news !== heard) ((heard = news), (links = messageLinks(events, agents)))
    for (const l of links) {
      let a = at.get(l.from), b = at.get(l.to)
      if (!a || !b) continue
      if (a.x > b.x) [a, b] = [b, a]
      const cls = now - l.ts < BRIGHT_MS ? 'msg' : 'msg old'
      const from = a.y + mid + BELOW, to = b.y + mid + BELOW
      // same column: down the strip to its left. Else: out to the right, along the gap between two rows, in from the left.
      paths.push([
        a.x === b.x
          ? `M${a.x} ${from}H${a.x - GUTTER}V${to}H${b.x}`
          : `M${a.x + NODE_W} ${from}H${a.x + NODE_W + GUTTER}V${b.y - (ROW - NODE_H) / 2}H${b.x - GUTTER}V${to}H${b.x}`,
        cls
      ])
    }
    const next = JSON.stringify([names, paths])
    if (next !== drawn) {
      drawn = next
      labels.replaceChildren(
        ...names.map((n) => {
          const e = make('div', 'g-label', n.text)
          e.style.top = `${n.top}px`
          return e
        })
      )
      lines.replaceChildren(
        ...paths.map(([d, cls]) => {
          const e = document.createElementNS(SVG, 'path')
          e.setAttribute('d', d)
          if (cls) e.setAttribute('class', cls)
          return e
        })
      )
      key.hidden = !paths.some(([, cls]) => cls)
    }

    empty.hidden = nodes.length > 0
    bar.hidden = !nodes.length
    const all = [...at.values()]
    const size = { w: Math.max(0, ...all.map((p) => p.x)) + NODE_W + 2 * GUTTER, h: Math.max(0, ...all.map((p) => p.y)) + NODE_H + ROW }
    if (size.w !== bounds.w || size.h !== bounds.h) {
      bounds = size
      if (view !== 'own') refit()
    }
  }

  let drag: { x: number; y: number; cx: number; cy: number } | undefined
  let moved = false
  box.onpointerdown = (e) => {
    moved = false
    if (e.button === 0 && !(e.target as Element).closest('.k-zoom')) drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y }
  }
  box.onpointermove = (e) => {
    if (!drag) return
    if (!(e.buttons & 1)) return void (drag = undefined)
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    if (!moved) {
      if (Math.hypot(dx, dy) < 5) return
      moved = true
      view = 'own'
      box.setPointerCapture(e.pointerId)
    }
    cam = { ...cam, x: drag.cx + dx, y: drag.cy + dy }
    apply()
  }
  box.onpointerup = box.onpointercancel = () => void (drag = undefined)
  box.onwheel = (e) => {
    e.preventDefault()
    const r = box.getBoundingClientRect()
    zoom(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015))
  }

  // framed by hand and then shrunk past everything: frame it again
  const lost = (): boolean => {
    const v = box.getBoundingClientRect()
    return v.width > 0 && rows.size > 0 && ![...rows.values()].some(({ b }) => {
      const r = b.getBoundingClientRect()
      return r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom
    })
  }
  const ro = new ResizeObserver(() => {
    if (view === 'own' && lost()) view = 'auto'
    if (view !== 'own') refit()
  })
  ro.observe(box)
  const unsub = onAgentsChanged(draw)
  // finished agents fade, quiet sessions leave and a fresh message dims without any new data
  const timer = setInterval(() => document.hidden || draw(), 1000)
  draw()
  return () => {
    unsub()
    clearInterval(timer)
    ro.disconnect()
  }
})
