import { registerView } from './map'
import { getAgents, getEvents, isOpen, nameBox, newAgent, onAgentsChanged, openAgent, summaryOf } from './panels'
import { mapNodes, type MapNode } from './map-model'
import {
  ART,
  armsName,
  bodyName,
  cookBox,
  fitStep,
  fitView,
  kitchenScene,
  followRows,
  rowBox,
  signLines,
  graphemes,
  tagSpot,
  tagWidth,
  walkAt,
  cooksOut,
  ZOOM,
  zoomBy,
  anchorAt,
  type Anchor,
  zoomSteps,
  type Row,
  type Scene,
  type Sprite
} from './kitchen-model'
import { paintRoom, type Glow } from './kitchen-room'
import { ACTION_LABEL, actionOf, lastToolName, type Action } from './cook-action'
import { COMPANY, HAT, ROLE_NAME, companyOf } from '../shared/kitchen'
import type { Agent } from '../shared/types'
import { projectName, shortModel } from './tree-model'
import { chipEl, faceEl, lookOf } from './face'
import { icon, type IconName } from './icons'

const FRAME_MS = 200
const SETTLE_MS = 2000 // agents listed this soon after opening the view were already there: they do not walk in
const HANDS_MS = 10_000 // this long after the owner dragged or zoomed, only the sidebar tells them
const GLIDE_MS = 200
const SPRITES = ART.sprites
const room = ART.room
const deep = room.deep
const sheet = new Image()
sheet.src = new URL('./assets/kitchen.png', import.meta.url).href

let kept: Scene | undefined // survives switching views, so tables and cooks are where they were
let keptView: { z: number; ox: number; oy: number; dpr: number } | undefined // only a view the owner chose
let movedByItself = 0 // the last automatic move, on any visit: two cooks must not send the view back and forth

interface Cook {
  s: Sprite
  agent: Agent
  action: Action
  row: Row
}
interface Seat {
  el: HTMLButtonElement
  tag: HTMLElement
  sig: string
  cook: Cook
  tagTop?: number // CSS px, set while the cook waits partly in view
}

const make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls: string,
  text = ''
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}

// ---- signs: VT323 in screen pixels, so a long name can be written smaller than the art's own pixels allow ----
const signFont = (px: number): string => `${px}px VT323`
const pen = document.createElement('canvas').getContext('2d')!
const OVER = 8 // measured large, so small letters add up without rounding
const letterW = (ch: string, size: number): number => (ch === ' ' ? (size * 4) / 17.5 : pen.measureText(ch).width / OVER)
const measure = (t: string, size: number): number => {
  pen.font = signFont(size * OVER)
  return graphemes(t).reduce((w, ch) => w + letterW(ch, size), 0)
}
const SIGN_MID = 38 // of the board, not of the picture with its shadow
const SIGN_CENTRE = deep.sign.one - 5 // likewise, down: the middle of the writing
const signs = new Map<string, HTMLCanvasElement>()
let signScale = 0
/** The writing on a session's sign, the size of the whole board, at `k` screen pixels per art pixel. */
function signFor(name: string, k: number): HTMLCanvasElement {
  if (k !== signScale) (signs.clear(), (signScale = k))
  const old = signs.get(name)
  if (old) return old
  const { size, lines } = signLines(name, measure)
  const c = document.createElement('canvas')
  c.width = SPRITES['deep/sign'].w * k
  c.height = SPRITES['deep/sign'].h * k
  const g = c.getContext('2d')!
  g.fillStyle = room.signText.color // an emoji keeps its own colours
  lines.forEach((line, i) => {
    // the lines sit around the middle, 0.8 of the size apart; a letter's foot is 2/7 of it below its middle
    const base = Math.round((SIGN_CENTRE + (i - (lines.length - 1) / 2) * size * 0.8 + (size * 2) / 7) * k)
    let at = SIGN_MID - measure(line, size) / 2
    g.font = signFont(size * k)
    pen.font = signFont(size * OVER)
    for (const ch of graphemes(line)) {
      g.fillText(ch, Math.round(at * k), base)
      at += letterW(ch, size)
    }
  })
  if (signs.size > 100) signs.clear()
  signs.set(name, c)
  return c
}

registerView('kitchen', (host) => {
  const root = make('div', 'k-scene')
  const canvas = make('canvas', '')
  canvas.setAttribute('aria-hidden', 'true')
  const screen = canvas.getContext('2d', { alpha: false })!
  const large = document.createElement('canvas').getContext('2d', { alpha: false })! // the picture before it is shrunk to a size between two whole ones
  let ctx = screen
  const layer = make('div', 'k-cooks')
  const signLayer = make('div', 'k-signs') // under the cooks, who win where the two meet
  signLayer.setAttribute('aria-hidden', 'true') // the keyboard renames with the pencil in the panel
  const card = make('div', 'k-card')
  card.hidden = true
  const button = (label: string, ic: IconName, fn: () => void): HTMLButtonElement => {
    const b = make('button', 'ib')
    b.title = label
    b.setAttribute('aria-label', label)
    b.append(icon(ic))
    b.onclick = fn
    return b
  }
  const minus = button('Zoom out', 'minus', () => zoomTo(zoomBy(z, -1)))
  const plus = button('Zoom in', 'plus', () => zoomTo(zoomBy(z, 1)))
  const fitBtn = make('button', 'btn plain', 'Fit')
  fitBtn.title = 'Fit to screen'
  fitBtn.onclick = () => {
    chosen = false
    refit()
  }
  const zoomBar = make('div', 'k-zoom')
  zoomBar.setAttribute('role', 'group')
  zoomBar.setAttribute('aria-label', 'Zoom')
  const more = make('span', 'k-more')
  zoomBar.append(more, minus, plus, fitBtn)
  const empty = make('div', 'k-empty')
  const start = make('button', 'btn main')
  start.append(icon('plus'), 'New agent')
  start.onclick = () => void newAgent()
  empty.append(
    make('h2', '', 'The kitchen is empty'),
    make(
      'p',
      '',
      'A project appears here when an agent works in its folder. New agent asks for the folder; Claude sessions in your other terminals show up by themselves.'
    ),
    start
  )
  root.append(canvas, signLayer, layer, zoomBar, empty, card)
  host.append(root)

  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const off = new AbortController()
  let live = true
  const opened = Date.now()
  const firstOpening = !kept
  let nodes: MapNode[] = []
  let loaded = 0
  let scene: Scene = { rows: [], width: room.minW, height: room.minH }
  const seats = new Map<string, Seat>()
  const boards = new Map<string, HTMLElement>() // by session: what is pointed at and double-clicked
  let naming: { id: string; z: number; box: ReturnType<typeof nameBox> } | undefined
  let missed: string | undefined // started waiting while the box was open
  let rowSig = ''
  let carded = '' // whose card is showing
  let cardText = ''
  // z = screen pixels per art pixel: whole, or 1/2 and 1/4. ox, oy, W, H are whole screen pixels.
  let z = 2,
    ox = 0,
    oy = 0,
    W = 0,
    H = 0,
    dpr = 1
  let chosen = false // the owner zoomed or dragged: leave the view alone
  let touched = 0 // when they last did, so a cook that starts waiting does not pull the view from under them
  let slide = 0
  let shown = '' // the cook the owner last opened or focused: a panel beside the kitchen must not hide it
  let asker = '' // the waiting cook last brought into view: Fit prefers it while it still waits
  let raf = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  // never a gap beside or below the room, until below Fit's smallest step it stops growing and sits in the middle
  const roomW = (): number => Math.max(scene.width, Math.ceil(W / Math.max(zoomSteps(dpr).min, z)))
  const roomH = (): number => Math.max(scene.height, Math.ceil(H / Math.max(zoomSteps(dpr).min, z)))
  const doorX = (): number => roomW() - room.wall.door.right + SPRITES.door.w / 2

  // ---- what is in the room ----
  const cooksNow = (): Cook[] => {
    const agents = getAgents(),
      events = getEvents()
    return scene.rows.flatMap((row) =>
      [...(row.chef ? [row.chef] : []), ...row.cooks].flatMap((s) => {
        const agent = agents.get(s.id)
        if (!agent) return []
        const action = actionOf(agent, lastToolName(events.get(s.id)), s.state === 'work')
        return [{ s, agent, action, row }]
      })
    )
  }
  const modelOf = (a: Agent): string => shortModel(a.model)
  const madeBy = (a: Agent): string => {
    const co = COMPANY[companyOf(a)].name,
      m = modelOf(a)
    return m.toLowerCase().startsWith(co.toLowerCase()) ? m : `${co} ${m}`.trim() // not "Grok grok-4"
  }
  const isWalking = (s: Sprite): boolean => s.state === 'walk-in' || s.state === 'walk-out'
  const onWay = (s: Sprite, now: number): { x: number; y: number } =>
    walkAt(s, (s.door ??= doorX()), now)

  /** Brings scene and buttons up to date; true when the picture changed. */
  const sync = (now: number): boolean => {
    if (now - loaded > 1000) {
      loaded = now
      const all = [...getAgents().values()]
      nodes = mapNodes(all, now)
    }
    const known = new Set(scene.rows.map((r) => r.sessionId))
    const before = kept?.rows ?? []
    const settling = now - opened < SETTLE_MS
    kept = scene = kitchenScene(nodes, kept, now, reduced.matches, settling, settling && firstOpening)
    // rows below an ended session move up: the view goes with the one in its middle (Fit places it anew anyway)
    const moved = W ? -followRows(before, scene.rows, (H / 2 - oy) / z) * z : 0 // the row went up: the room comes down
    oy += moved
    if (drag) drag.oy += moved
    const cooks = cooksNow()
    let changed = false
    const here = new Set(cooks.map((c) => c.s.id))
    for (const [id, seat] of seats) {
      if (here.has(id)) continue
      if (seat.el === document.activeElement)
        (
          (seat.el.nextElementSibling ?? seat.el.previousElementSibling) as HTMLElement | null
        )?.focus()
      if (carded === id) hideCard()
      seat.el.remove()
      seats.delete(id)
      changed = true
    }
    let last: Element | undefined
    let asks: string | undefined // a cook that has just started waiting
    for (const c of cooks) {
      if (c.action === 'wait' && seats.get(c.s.id)?.cook.action !== 'wait') asks ??= c.s.id
      let seat = seats.get(c.s.id)
      if (!seat) seats.set(c.s.id, (seat = newSeat(c)))
      seat.cook = c
      const a = c.agent
      const sig = [
        c.s.x,
        c.s.y,
        c.s.state,
        c.action,
        a.title,
        a.tab,
        a.model,
        companyOf(a),
        lookOf(a.id)
      ].join('|')
      if (seat.sig !== sig) {
        seat.sig = sig
        changed = true
        fillSeat(seat)
      }
      // only a new button is put in: moving one that is there would take its focus away
      if (!seat.el.isConnected) {
        if (last) last.after(seat.el)
        else layer.prepend(seat.el)
      }
      last = seat.el
    }
    if (syncBoards()) changed = true
    if (naming?.box.stale(getAgents().get(naming.id))) naming.box.lose()
    empty.hidden = scene.rows.length > 0
    zoomBar.hidden = !empty.hidden
    // the width can change alone: a walk past a table that shrank ends
    const sig = `${scene.width} ` + scene.rows.map((r) => `${r.sessionId}:${r.y}:${r.steps}`).join(' ')
    if (sig !== rowSig) {
      rowSig = sig
      changed = true
      const joined = scene.rows.find((r) => !known.has(r.sessionId))
      place() // a room that shrank pulls the view back first
      const lost = dropLostView()
      if (lost || (W && !chosen && !naming && (panelsShut() || !seats.size || fitted().z !== z))) {
        refit()
        if (seats.get(shown)?.el === document.activeElement) reveal(shown) // Fit must not leave the cook the keyboard is on
      }
      if (joined && isOpen(joined.sessionId) && !chosen && !naming && !panelsShut()) reveal((shown = joined.sessionId)) // New agent opens a panel: its cook must not be behind it
    } else if (changed) place()
    if (naming) missed = asks ?? missed
    else if (missed && !drag && now - Math.max(touched, movedByItself) > HANDS_MS) {
      if (seats.get(missed)?.cook.action === 'wait') asks ??= missed
      missed = undefined
    }
    if (asks && !drag && !naming && now - Math.max(touched, movedByItself) > HANDS_MS && show(asks)) {
      movedByItself = now
      shown = asks // a resize beside a panel must not leave the cook just moved to
    }
    const open = seats.get(carded)
    if (open && cardLines(open.cook).join('\n') !== cardText) showCard(open)
    return changed
  }
  const panelsShut = (): boolean => document.getElementById('panels')!.hidden

  // ---- the signs ----
  /** One per table, saying the whole name and the project on pointing; true when a sign's words changed. */
  const syncBoards = (): boolean => {
    let changed = false
    const here = new Set(scene.rows.map((r) => r.sessionId))
    for (const [id, el] of boards) if (!here.has(id)) (el.remove(), boards.delete(id), (changed = true))
    for (const id of here) {
      let el = boards.get(id)
      if (!el) {
        boards.set(id, (el = make('div', 'k-sign')))
        el.ondblclick = () => editSign(id)
        signLayer.append(el)
      }
      const a = getAgents().get(id)
      const says = a ? `${a.title}\n${projectName(a.tab)} project` : ''
      if (el.title !== says) (el.title = says), (changed = true)
    }
    return changed
  }
  const editSign = (id: string): void => {
    const a = getAgents().get(id)
    if (!a?.conversation || naming) return
    hideCard()
    const box = nameBox(a, () => (naming = undefined))
    naming = { id, z, box }
    root.append(box.el)
    box.el.focus()
    placeSigns()
    box.el.select()
  }
  /** The signs and the open text box go with their tables; the box closes on another zoom or a sign out of view. */
  const placeSigns = (): void => {
    const s = SPRITES['deep/sign']
    for (const r of scene.rows) {
      const el = boards.get(r.sessionId)
      if (!el) continue
      el.style.left = `${(ox + (r.x + deep.sign.at[0]) * z) / dpr}px`
      el.style.top = `${(oy + (r.y + deep.sign.at[1]) * z) / dpr}px`
      el.style.width = `${(s.w * z) / dpr}px`
      el.style.height = `${(s.h * z) / dpr}px`
    }
    if (!naming) return
    const { id, box } = naming
    const row = scene.rows.find((r) => r.sessionId === id)
    if (naming.z !== z) return box.close()
    if (!row) return box.lose() // the session left: the box stays where it is
    const left = (ox + (row.x + deep.sign.at[0]) * z) / dpr
    const top = (oy + (row.y + deep.sign.at[1]) * z) / dpr
    if (left + (s.w * z) / dpr < 0 || left > W / dpr || top + (s.h * z) / dpr < 0 || top > H / dpr) return box.close()
    const x = left + (SIGN_MID * z) / dpr
    const y = top + (SIGN_CENTRE * z) / dpr
    const inside = (v: number, size: number, view: number): number => Math.max(4, Math.min(view - size - 4, v - size / 2))
    box.el.style.left = `${inside(x, box.el.offsetWidth, W / dpr)}px`
    box.el.style.top = `${inside(y, box.el.offsetHeight, H / dpr)}px`
  }

  // ---- buttons over the cooks ----
  const newSeat = (cook: Cook): Seat => {
    const el = make('button', 'k-cook')
    const tag = make('span', 'k-tag')
    el.append(tag)
    const seat: Seat = { el, tag, sig: '', cook }
    const id = cook.s.id
    el.onclick = (e) => {
      if (moved && e.detail) return // the end of a drag; a key press has detail 0
      hideCard()
      openAgent(id) // which asks for this cook through 'show-cook'
    }
    el.onpointerenter = () => !drag && showCard(seat)
    el.onpointerleave = () => hideCard()
    el.onfocus = () => {
      if (!el.matches(':focus-visible')) return
      touched = Date.now()
      reveal((shown = id))
      showCard(seat)
    }
    el.onblur = () => hideCard()
    return seat
  }
  const fillSeat = ({ el, tag, cook: { s, agent, action } }: Seat): void => {
    el.classList.toggle('needs', action === 'wait')
    el.classList.toggle('walking', isWalking(s)) // no tag while walking: it would pass over other cooks
    el.setAttribute(
      'aria-label',
      `${agent.title}, ${ROLE_NAME[s.role]}, ${madeBy(agent)}, ${projectName(agent.tab)} project. ${ACTION_LABEL[action]}`
    )
    const name = make('span', 'k-name')
    name.append(make('span', '', agent.title), make('small', '', modelOf(agent)))
    // a near cook is seen from behind: its tag carries the face
    tag.replaceChildren(s.near ? faceEl(agent, 24) : chipEl(agent), name)
  }
  const putSeat = (seat: Seat, now: number): void => {
    const { el, tag, cook } = seat
    const { s } = cook
    const at = isWalking(s) ? { ...s, ...onWay(s, now) } : s
    const b = cookBox(at)
    el.style.left = `${(ox + b.x * z) / dpr}px`
    el.style.top = `${(oy + b.y * z) / dpr}px`
    el.style.width = `${(b.w * z) / dpr}px`
    el.style.height = `${(b.h * z) / dpr}px`
    const wide = tagWidth(tagSpot(s).max, z, dpr, cook.action === 'wait')
    tag.hidden = !wide // the hover card still names the cook
    tag.style.maxWidth = `${wide}px`
    // a waiting cook partly in view keeps tag and "!" inside all four edges, moved no further than that takes
    seat.tagTop = undefined
    let move = ''
    const l = (ox + b.x * z) / dpr,
      t = (oy + b.y * z) / dpr,
      vw = W / dpr,
      vh = H / dpr
    const partly = l < vw && l + (b.w * z) / dpr > 0 && t < vh && t + (b.h * z) / dpr > 0
    if (cook.action === 'wait' && !isWalking(s) && partly) {
      const mid = (ox + at.x * z) / dpr,
        half = tag.offsetWidth / 2,
        high = tag.offsetHeight
      const x = Math.max(half, Math.min(vw - half, mid))
      const floor = !zoomBar.hidden && x + half > zoomBar.offsetLeft ? zoomBar.offsetTop - 4 : vh
      const bell = (SPRITES[`bubble/${s.near ? 'near-' : ''}wait/0`].h * callScale()) / dpr // room for the "!" above the tag
      const natural = (oy + (b.y + b.h) * z) / dpr
      seat.tagTop = Math.max(Math.min(natural, floor - high), Math.min(bell, floor - high))
      move = `${x - mid}px ${seat.tagTop - natural}px`
    }
    tag.style.translate = move
    if (carded === s.id) showCard(seat)
  }

  /** The size of an "!" moved in from an edge: as at Fit, or it would hide the face. */
  const callScale = (): number => Math.min(Math.max(Math.round(z), zoomSteps(dpr).min), zoomSteps(dpr).fit)

  const cardLines = ({ s, agent }: Cook): string[] => {
    const { doing, now } = summaryOf(agent)
    return [
      agent.title,
      `${ROLE_NAME[s.role]}, ${madeBy(agent)}`,
      doing === agent.title ? '' : doing,
      now
    ]
  }
  const showCard = ({ el, cook }: Seat): void => {
    const { agent } = cook
    const lines = cardLines(cook)
    carded = agent.id
    cardText = lines.join('\n')
    const text = make('div', '')
    text.append(make('strong', '', lines[0]), make('p', 'k-quiet', lines[1]))
    if (lines[2]) text.append(make('p', '', lines[2]))
    text.append(make('p', agent.status === 'needs-you' ? 'k-need' : '', lines[3]))
    card.replaceChildren(faceEl(agent, 72), text)
    card.hidden = false
    const r = el.getBoundingClientRect(),
      v = root.getBoundingClientRect(),
      w = card.offsetWidth,
      h = card.offsetHeight
    const x = r.right + 12 + w <= v.right ? r.right + 12 : r.left - 12 - w
    card.style.left = `${Math.max(8, Math.min(v.width - w - 8, x - v.left))}px`
    card.style.top = `${Math.max(8, Math.min(v.height - h - 8, r.top - v.top))}px`
  }
  const hideCard = (): void => {
    carded = ''
    card.hidden = true
  }

  // ---- camera ----
  const place = (): void => {
    const clamp = (o: number, view: number, size: number): number =>
      size < view ? Math.round((view - size) / 2) : Math.min(0, Math.max(view - size, Math.round(o)))
    ox = clamp(ox, W, roomW() * z)
    oy = clamp(oy, H, roomH() * z)
    const now = Date.now()
    for (const seat of seats.values()) putSeat(seat, now)
    placeSigns()
    // cooks, not tables: a long table's far end can be hidden while the table is not
    const out = cooksOut(
      scene.rows
        .flatMap((r) => (r.chef ? [r.chef, ...r.cooks] : r.cooks))
        .filter((s) => s.state !== 'walk-out')
        .map(cookBox),
      { z, ox, oy },
      W,
      H
    )
    more.textContent = out ? `${out} more out of view` : ''
    more.hidden = !out
    minus.disabled = z <= ZOOM.min
    plus.disabled = z >= ZOOM.max
    request()
  }
  /** Where Fit puts the view. */
  const fitted = (): { z: number; x: number; y: number } => {
    const step = fitStep(scene.width, scene.height, W, H, dpr)
    if (!scene.rows.length) return { z: step, x: 0, y: 0 }
    const waiting = [seats.get(asker), ...seats.values()].find(
      (s) => s?.cook.action === 'wait'
    )?.cook
    return fitView(
      scene.rows.map(rowBox),
      waiting && cookBox(waiting.s),
      W,
      H,
      zoomSteps(dpr).min,
      step
    )
  }
  /** A view the owner chose that shows no table any more is given up; true when it was. */
  const dropLostView = (): boolean => {
    const seen = scene.rows
      .map(rowBox)
      .some(
        (b) =>
          ox + (b.x + b.w) * z > 0 &&
          ox + b.x * z < W &&
          oy + (b.y + b.h) * z > 0 &&
          oy + b.y * z < H
      )
    if (!chosen || drag || seen) return false
    chosen = false
    return true
  }
  const refit = (): void => {
    stopGlide()
    const f = fitted()
    z = f.z
    ox = -f.x * z
    oy = -f.y * z
    place()
  }
  const zoomTo = (n: number, at = anchorAt(undefined, W / 2, H / 2, { z, ox, oy })): void => {
    n = Math.min(ZOOM.max, Math.max(ZOOM.min, n))
    if (n === z) return
    z = n
    ox = at.px - at.ax * z
    oy = at.py - at.ay * z
    chosen = true
    shown = ''
    touched = Date.now()
    stopGlide()
    hideCard()
    place()
  }
  const reveal = (id: string): void => {
    // only pans when the cook would be cut off
    stopGlide()
    const seat = seats.get(id)
    if (!seat) return
    const b = cookBox(seat.cook.s),
      m = 40 * dpr
    const l = ox + b.x * z,
      t = oy + b.y * z
    if (l >= m && l + b.w * z <= W - m && t >= m && t + b.h * z <= H - m) return
    ox = W / 2 - (b.x + b.w / 2) * z
    oy = H / 2 - (b.y + b.h / 2) * z
    place()
  }
  const stopGlide = (): void => cancelAnimationFrame(slide)
  /** reveal, gliding there (with reduced motion it jumps); true when the view moved. */
  const show = (id: string): boolean => {
    const action = seats.get(id)?.cook.action
    if (!action || action === 'leave') return false // nobody to show: leave a glide under way alone
    if (action === 'wait') asker = id
    const x = ox,
      y = oy
    reveal(id)
    const dx = ox - x,
      dy = oy - y
    if (!dx && !dy) return false
    if (reduced.matches) return true
    const to = { x: ox, y: oy },
      from = performance.now()
    const step = (t: number): void => {
      const left = 1 - Math.min(1, Math.max(0, (t - from) / GLIDE_MS))
      ox = to.x - dx * left
      oy = to.y - dy * left
      place()
      if (left) slide = requestAnimationFrame(step)
    }
    step(from)
    return true
  }

  let drag: { x: number; y: number; ox: number; oy: number } | undefined
  let moved = false
  root.onpointerdown = (e) => {
    moved = false
    stopGlide()
    if (e.button === 0 && !(e.target as Element).closest('.k-zoom, .k-empty, .name-box'))
      drag = { x: e.clientX, y: e.clientY, ox, oy }
  }
  root.onpointermove = (e) => {
    if (!drag) return
    if (!(e.buttons & 1)) return endDrag() // let go outside the scene
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!moved) {
      if (Math.hypot(dx, dy) < 5) return
      moved = true
      root.setPointerCapture(e.pointerId)
      root.classList.add('drag')
      hideCard()
      naming?.box.close()
    }
    ox = drag.ox + dx * dpr
    oy = drag.oy + dy * dpr
    chosen = true
    shown = ''
    place()
  }
  const endDrag = (): void => {
    if (drag && moved) touched = Date.now()
    drag = undefined
    root.classList.remove('drag')
  }
  root.onpointerup = root.onpointercancel = endDrag
  let wheel = 0
  let held: Anchor | undefined
  root.onwheel = (e) => {
    e.preventDefault()
    if (!scene.rows.length) return
    wheel += e.deltaY
    if (Math.abs(wheel) < 60) return
    const r = root.getBoundingClientRect()
    const at = anchorAt(held, (e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr, { z, ox, oy })
    zoomTo(zoomBy(z, wheel < 0 ? 1 : -1), at)
    held = { ...at, z, ox, oy }
    wheel = 0
  }

  // ---- drawing, in art pixels ----
  const put = (name: string, x: number, y: number): void => {
    const b = SPRITES[name]
    ctx.drawImage(sheet, b.x, b.y, b.w, b.h, x - b.ox, y - b.oy, b.w, b.h)
  }
  const wall = room.wall
  const bays = (): number[] => {
    const step = SPRITES.counter.w - 1 // the ink lines overlap
    const first = wall.oven.x + SPRITES['oven/0'].w + 2
    return Array.from(
      { length: Math.floor((roomW() - wall.door.right - first) / step) },
      (_, i) => first + i * step
    )
  }
  const paper = document.createElement('canvas') // wall and floor, painted once per room
  let paperSig = ''
  const drawRoom = (f: number): void => {
    const w = roomW(),
      h = roomH(),
      bay = bays()
    const glows: Glow[] = [
      { kind: 'oven', x: wall.oven.x, y: wall.oven.y },
      ...bay.flatMap((x, i): Glow[] =>
        i % 2 ? [{ kind: 'window', x: x + 12, y: wall.window.y }] : []
      ),
      ...scene.rows.map((r): Glow => ({
        kind: 'table',
        x: r.x + (r.steps * deep.step) / 2 + deep.glow[0],
        y: r.y + deep.glow[1]
      }))
    ]
    const sig = JSON.stringify([w, h, glows])
    if (sig !== paperSig) {
      paperSig = sig
      paper.width = w
      paper.height = h
      paper.getContext('2d')!.putImageData(new ImageData(paintRoom(w, h, glows), w, h), 0, 0)
    }
    ctx.drawImage(paper, 0, 0)
    bay.forEach((x, i) => {
      put(i % 2 ? 'counter-sink' : 'counter', x, wall.counter.y)
      put(i % 2 ? `window/${f}` : `rail/${f}`, x + 12, i % 2 ? wall.window.y : wall.rail.y)
    })
    put(`oven/${f}`, wall.oven.x, wall.oven.y)
    put('door', w - wall.door.right, wall.door.y)
    put('shelves', w - wall.shelves.right, wall.shelves.y)
  }
  const drawBody = (c: Cook, f: number, x: number, y: number): void => {
    const face = lookOf(c.agent.id)
    put(
      bodyName(companyOf(c.agent), HAT[c.s.role], face, !reduced.matches && f === (face * 3) % 8),
      x,
      y
    )
  }
  const drawArms = (c: Cook, f: number, x: number, y: number): void =>
    put(armsName('do', c.action, companyOf(c.agent), lookOf(c.agent.id), f), x, y)
  const bobOf = (c: Cook, f: number): number =>
    (room.bob as Partial<Record<Action, number[]>>)[c.action]?.[f] ?? 0
  /** Walking in, or out with a wave: always on the move, seen from the front. */
  const drawStanding = (c: Cook, f: number, pose: 'stand' | 'walk', x: number, y: number): void => {
    put('shadow', x, y)
    drawBody(c, f, x, y + room.stepBob[f])
    put(armsName(pose, 'leave', companyOf(c.agent), lookOf(c.agent.id), f), x, y + room.stepBob[f])
  }
  const drawFar = (row: Row, cooks: Cook[], f: number): void => {
    for (const c of cooks) drawBody(c, f, c.s.x, c.s.y + bobOf(c, f)) // the table hides their legs; arms and tools go on top of it
    put('deep/left', row.x, row.y)
    for (let k = 0; k < row.steps; k++) put('deep/mid', row.x + k * deep.step, row.y)
    put('deep/right', row.x + row.steps * deep.step, row.y)
    put('deep/cloth', row.x + deep.cloth[0], row.y + deep.cloth[1])
    for (const c of cooks) {
      drawArms(c, f, c.s.x, c.s.y)
      // the "!" of a waiting cook is drawn last, by drawCalls
      if (c.action === 'call')
        put(
          `bubble/call/${f}`,
          c.s.x,
          c.s.y + deep.bubbleDrop + (HAT[c.s.role] === 'toque' ? 0 : room.bubbleDrop)
        )
    }
    // the session's name on the sign; pointing at it says the project
    const x = row.x + deep.sign.at[0],
      y = row.y + deep.sign.at[1]
    put('deep/sign', x, y)
    const { w, h } = SPRITES['deep/sign']
    ctx.drawImage(signFor(getAgents().get(row.sessionId)?.title ?? '', Math.max(1, Math.ceil(z))), x, y, w, h)
  }
  /** The near side, seen from behind, in front of the table. */
  const drawNear = (cooks: Cook[], f: number): void => {
    for (const c of cooks) {
      const { x, y, role } = c.s,
        face = lookOf(c.agent.id),
        co = companyOf(c.agent),
        by = y + bobOf(c, f),
        eyes = !reduced.matches && f === (face * 3) % 8 ? 'blink' : 'open'
      put('shadow', x, y)
      put(`near-torso/${co}/${face}`, x, by)
      put(`near-head/${HAT[role]}/${face}/${eyes}`, x, by)
      put(`near-prop/${c.action}/${f}`, x, y)
      put(armsName('near', c.action, co, face, f), x, y)
      if (c.action === 'call') put(`bubble/near-call/${f}`, x, y)
    }
  }

  /** The "!" of a waiting cook: over everything, never smaller than at Fit's smallest step, never off an edge. */
  const drawCalls = (f: number): void => {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.imageSmoothingEnabled = false
    for (const { cook: c, tagTop } of seats.values()) {
      if (c.action !== 'wait' || isWalking(c.s)) continue
      const b = SPRITES[`bubble/${c.s.near ? 'near-' : ''}wait/${f}`],
        drop = deep.bubbleDrop + (HAT[c.s.role] === 'toque' ? 0 : room.bubbleDrop),
        y = c.s.y + (c.s.near ? 0 : drop),
        mid = ox + (c.s.x - b.ox + b.w / 2) * z,
        foot = oy + (y - b.oy + b.h) * z
      let size = Math.max(Math.round(z), zoomSteps(dpr).min),
        left = mid - (b.w * size) / 2,
        top = foot - b.h * size
      const floor = (tagTop ?? 0) * dpr
      if (tagTop !== undefined && (left < 0 || left + b.w * size > W || top < 0 || foot > floor)) {
        size = callScale()
        left = Math.max(0, Math.min(W - b.w * size, mid - (b.w * size) / 2))
        top = Math.max(0, Math.min(floor, foot) - b.h * size)
      }
      ctx.drawImage(sheet, b.x, b.y, b.w, b.h, Math.round(left), Math.round(top), b.w * size, b.h * size)
    }
  }

  const paint = (now: number): void => {
    const f = reduced.matches ? 0 : Math.floor(now / FRAME_MS) % 8
    // between whole sizes: drawn at the next whole one, then shrunk, or pixels come out uneven and gaps show between the pieces
    const size = z > 1 ? Math.ceil(z) : z,
      k = size / z
    if (k > 1) {
      ctx = large
      const w = Math.ceil(W * k),
        h = Math.ceil(H * k)
      if (large.canvas.width !== w) large.canvas.width = w
      if (large.canvas.height !== h) large.canvas.height = h
    }
    ctx.setTransform(size, 0, 0, size, ox * k, oy * k)
    ctx.imageSmoothingEnabled = z < 1 // below 1 pixels are dropped unless smoothed
    if (roomW() * z < W || roomH() * z < H) {
      ctx.fillStyle = getComputedStyle(root).getPropertyValue('--soot') // the theme's darkest
      ctx.fillRect(-ox / z, -oy / z, W / z, H / z)
    }
    drawRoom(f)
    const cooks = [...seats.values()].map((s) => s.cook)
    // back to front, so whoever walks past goes behind or in front as they should
    const things: [number, () => void][] = scene.rows.flatMap((row) => {
      const own = cooks.filter((c) => c.row.sessionId === row.sessionId && !isWalking(c.s))
      return [
        [
          row.y + deep.far[1],
          () =>
            drawFar(
              row,
              own.filter((c) => !c.s.near),
              f
            )
        ],
        [
          row.y + deep.near[1],
          () =>
            drawNear(
              own.filter((c) => c.s.near),
              f
            )
        ]
      ] as [number, () => void][]
    })
    for (const seat of seats.values()) {
      const c = seat.cook
      if (!isWalking(c.s)) continue
      const at = onWay(c.s, now)
      things.push([
        at.y - 0.5,
        () => drawStanding(c, f, c.s.state === 'walk-out' ? 'stand' : 'walk', at.x, at.y)
      ])
      putSeat(seat, now)
    }
    for (const [, draw] of things.sort((a, b) => a[0] - b[0])) draw()
    put('crate', 26, roomH() - 15)
    put('plant', roomW() - 26, roomH() - 8)
    if (k > 1) {
      ctx = screen
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(large.canvas, 0, 0, W * k, H * k, 0, 0, W, H)
    }
    drawCalls(f)
  }

  // ---- 5 pictures a second, smooth only while somebody walks; nothing at all while hidden or still ----
  let dirty = true
  const wake = (): void => {
    if (!raf && live) raf = requestAnimationFrame(run)
  }
  const request = (): void => {
    dirty = true
    wake()
  }
  const run = (): void => {
    raf = 0
    clearTimeout(timer)
    if (!live || document.hidden || !W || !H) return
    const now = Date.now()
    const changed = sync(now)
    if (sheet.complete && (changed || dirty || !reduced.matches)) paint(now)
    dirty = false
    cancelAnimationFrame(raf) // asked for by our own sync
    raf = 0
    if ([...seats.values()].some((s) => isWalking(s.cook.s))) raf = requestAnimationFrame(run)
    else timer = setTimeout(wake, reduced.matches ? 1000 : FRAME_MS) // still picture: only looks whether anything changed
  }

  const ro = new ResizeObserver(() => {
    const first = !W || !H
    const was = dpr
    dpr = window.devicePixelRatio || 1
    W = Math.round(root.clientWidth * dpr)
    H = Math.round(root.clientHeight * dpr)
    if (!W || !H) return
    canvas.width = W
    canvas.height = H
    canvas.style.width = `${W / dpr}px` // exactly one canvas pixel to one screen pixel, or the art would blur
    canvas.style.height = `${H / dpr}px`
    if (first && keptView?.dpr === dpr) {
      // back before the first sync, so a cook waiting out of view is still brought in from here
      ;({ z, ox, oy } = keptView)
      chosen = true
    }
    if (first) {
      sync(Date.now())
      dropLostView() // an empty kitchen changes no table, so sync did not look
    }
    // beside a panel the view only pans, unless the narrower room asks for another step
    if ((first ? !chosen : dpr !== was) || (!chosen && (panelsShut() || fitted().z !== z))) refit()
    else place()
    if (!first && !panelsShut()) show(shown)
    cancelAnimationFrame(raf)
    run() // a resized canvas is blank: paint before it is shown
  })
  ro.observe(root, { box: 'device-pixel-content-box' }) // this box also changes when only the display scaling does
  const unsub = onAgentsChanged(() => {
    loaded = 0
    request()
  })
  document.addEventListener('visibilitychange', request, { signal: off.signal })
  document.addEventListener('keydown', (e) => e.key === 'Escape' && hideCard(), {
    signal: off.signal
  })
  reduced.addEventListener('change', request, { signal: off.signal })
  // openAgent asks for its cook by id (sidebar, Answer, notification): the owner asked, so no waiting period
  document.addEventListener(
    'show-cook',
    (e) => {
      const id = (e as CustomEvent<string>).detail
      if (!seats.has(id)) return
      shown = id
      touched = Date.now() // opening a cook is the owner moving the view
      show(id)
    },
    { signal: off.signal }
  )
  sheet.addEventListener('load', request, { signal: off.signal })
  void document.fonts.load(signFont(17.5)).then(() => {
    signs.clear()
    request()
  })
  return () => {
    live = false
    stopGlide()
    if (W) keptView = chosen ? { z, ox, oy, dpr } : undefined
    unsub()
    off.abort()
    clearTimeout(timer)
    cancelAnimationFrame(raf)
    ro.disconnect()
  }
})
