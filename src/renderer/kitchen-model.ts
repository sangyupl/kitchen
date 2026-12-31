import type { MapNode } from './map-model'
import type { Action } from './cook-action'
import { HAT, type Company, type Role } from '../shared/kitchen'
import art from './assets/kitchen.json'

// Everything here is in art pixels; the view enlarges them by whole screen pixels.
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export const ART = art as Omit<typeof art, 'sprites'> & {
  sprites: Record<string, Box & { ox: number; oy: number }>
}

export const WALK_MS = 3000
const DOOR_Y = 124 // feet of a cook walking along the back wall
const AISLE = 24 // from the longest table to the floor cooks come down
const FLOOR = 40 // below the last row: room for the crate and the plant
const deep = art.room.deep

export interface Sprite {
  id: string
  role: Role
  x: number
  y: number
  slot: number // place at the table: 0 the head chef's, odd ones on the near side
  near: boolean
  state: 'walk-in' | 'work' | 'idle' | 'walk-out'
  since: number
  aisle: number // a walk's route is fixed when it starts: where it goes down the floor
  door?: number // and the door it uses (the view fills it in)
}
/** One session's table: (x, y) is the left edge of its first place and its far edge; `cooks` includes everyone walking out, the head chef too. */
export interface Row {
  sessionId: string
  x: number
  y: number
  steps: number
  chef?: Sprite
  cooks: Sprite[]
}
export interface Scene {
  rows: Row[]
  width: number
  height: number
}

const spot = (row: number, slot: number): { x: number; y: number; slot: number; near: boolean } => {
  const near = slot % 2 === 1,
    [dx, dy] = near ? deep.near : deep.far
  return { x: deep.x + dx + (slot >> 1) * deep.slot, y: deep.y + row * deep.pitch + dy, slot, near }
}
const tableEnd = (r: Row): number => r.x + r.steps * deep.step + deep.cap

const isLive = (n: MapNode): boolean =>
  n.agent.status !== 'done' && n.agent.status !== 'failed' && n.fade > 0
const sprites = (r: Row | undefined): Sprite[] => [...(r?.chef ? [r.chef] : []), ...(r?.cooks ?? [])]

/** Pure: where every table, chef and cook stands at `now`. The view works out the walk from state + since; with `still` nobody walks; with `settling` nobody new walks in; on the `first` opening rows go by start time. */
export function kitchenScene(
  nodes: MapNode[],
  prev: Scene | undefined,
  now: number,
  still: boolean,
  settling = false,
  first = settling
): Scene {
  const was = new Map(prev?.rows.flatMap(sprites).map((s) => [s.id, s]))
  const live = new Set(nodes.filter(isLive).map((n) => n.agent.id))
  // rows keep their order; new sessions go below, the oldest of them first
  // (on the first opening, sessions still arrive in batches: by start time alone)
  const order = (id: string): number => {
    if (first) return 0
    const i = prev?.rows.findIndex((r) => r.sessionId === id) ?? -1
    return i < 0 ? Infinity : i
  }
  const crews = nodes
    .filter((n) => n.depth === 0)
    .sort(
      (a, b) =>
        order(a.agent.id) - order(b.agent.id) || (a.agent.startedAt ?? 0) - (b.agent.startedAt ?? 0)
    )
    .flatMap((root) => {
      const old = prev?.rows.find((r) => r.sessionId === root.agent.id)
      const staying = nodes.filter((n) => n.rootId === root.agent.id && isLive(n))
      const leaving = still
        ? []
        : sprites(old)
            .filter((s) => !live.has(s.id))
            .map((s): Sprite =>
              s.state === 'walk-out'
                ? s
                : { ...s, state: 'walk-out', since: now, aisle: 0, door: undefined }
            )
            .filter((s) => now - s.since < WALK_MS)
      return staying.length || leaving.length ? [{ root, old, staying, leaving }] : []
    })
  const rows = crews.map(({ root, old, staying, leaving }, row): Row => {
    const sprite = (n: MapNode, slot: number): Sprite => {
      const b = was.get(n.agent.id)
      const old = b?.state === 'walk-out' ? undefined : b
      const walking = !still && (old ? old.state === 'walk-in' && now - old.since < WALK_MS : !settling)
      const state = walking ? 'walk-in' : n.working ? 'work' : 'idle'
      return {
        id: n.agent.id,
        role: n.role,
        ...spot(row, slot),
        state,
        ...(old && old.state === state
          ? { since: old.since, aisle: old.aisle, door: old.door }
          : { since: now, aisle: 0 })
      }
    }
    // a cook keeps its place; a newcomer takes the first free one, and a leaving cook's is free once it is out
    const helpers = staying.filter((n) => n.depth > 0)
    const taken = new Set([0, ...leaving.map((s) => s.slot)])
    const slots = new Map<string, number>()
    const take = (id: string, i: number): void => void (taken.add(i), slots.set(id, i))
    const here = new Map(sprites(old).map((s) => [s.id, s])) // a place is only its own table's
    for (const n of helpers) {
      const b = here.get(n.agent.id)
      if (b && !taken.has(b.slot)) take(n.agent.id, b.slot)
    }
    for (const n of helpers) {
      if (slots.has(n.agent.id)) continue
      let i = 1
      while (taken.has(i)) i++
      take(n.agent.id, i)
    }
    const chef = staying.includes(root) ? sprite(root, 0) : undefined
    const cooks = [
      ...helpers.map((n) => sprite(n, slots.get(n.agent.id)!)),
      ...leaving.map((s): Sprite => ({ ...s, ...spot(row, s.slot) }))
    ]
    return {
      sessionId: root.agent.id,
      x: deep.x,
      y: deep.y + row * deep.pitch,
      steps: Math.max(0, ...(chef ? [chef] : []).concat(cooks).map((s) => s.slot)) + 2,
      chef,
      cooks
    }
  })
  // one spare place stays free beside the longest table, so it can grow while somebody walks past
  const aisle = Math.max(0, ...rows.map(tableEnd)) + deep.step + AISLE
  const all = rows.flatMap(sprites)
  for (const s of all) s.aisle ||= aisle
  const walked = all.filter((s) => s.state === 'walk-in' || s.state === 'walk-out').map((s) => s.aisle)
  return {
    rows,
    width: Math.max(art.room.minW, Math.max(aisle, ...walked) + deep.slot / 2),
    height: Math.max(art.room.minH, ...rows.map((r) => r.y + deep.bottom + FLOOR))
  }
}

/** How far down the row in the middle of the view (art y `mid`) has moved, so that the view can go with it. */
export function followRows(before: Row[], after: Row[], mid: number): number {
  const far = (r: Row): number => Math.max(0, r.y + deep.top - mid, mid - r.y - deep.bottom)
  const looked = [...before].sort((a, b) => far(a) - far(b))[0]
  const now = looked && after.find((r) => r.sessionId === looked.sessionId)
  return now ? now.y - looked.y : 0
}

/** Feet of a cook on its way: along the back wall, down the floor beside the tables, then behind the cooks of its side to its place. Nobody crosses a table or walks in front of a standing cook. */
export function walkAt(
  s: Sprite,
  doorX: number,
  now: number
): { x: number; y: number } {
  const lane = s.y - (s.near ? 2 : 8)
  const path = [
    [doorX, DOOR_Y],
    [s.aisle, DOOR_Y],
    [s.aisle, lane],
    [s.x, lane],
    [s.x, s.y]
  ]
  const legs = path.slice(1).map(([x, y], i) => Math.abs(x - path[i][0]) + Math.abs(y - path[i][1]))
  const t = Math.min(1, Math.max(0, (now - s.since) / WALK_MS))
  let left = (s.state === 'walk-out' ? 1 - t : t) * legs.reduce((a, b) => a + b)
  let i = 0
  while (i < legs.length - 1 && left > legs[i]) left -= legs[i++]
  const f = legs[i] ? left / legs[i] : 1
  const at = (k: 0 | 1): number => Math.round(path[i][k] + (path[i + 1][k] - path[i][k]) * f)
  return { x: at(0), y: at(1) }
}

// ---- names in kitchen.json ----
export const bodyName = (
  co: Company,
  hat: (typeof HAT)[Role],
  face: number,
  blink: boolean
): string => `cook/${co}/${hat}/${face}/${blink ? 'blink' : 'open'}`
export const armsName = (
  pose: 'do' | 'stand' | 'walk' | 'near',
  action: Action,
  co: Company,
  face: number,
  frame: number
): string => `${pose === 'walk' ? pose : `${pose}/${action}`}/${co}/${art.face_skin[face]}/${frame}`

// ---- tags, Fit, signs ----
/** How many cooks have their middle outside the view. One larger than the view that covers the view's middle is being looked at. */
export function cooksOut(
  boxes: Box[],
  v: { z: number; ox: number; oy: number },
  W: number,
  H: number
): number {
  const seen = (from: number, size: number, view: number): boolean => {
    const mid = from + size / 2
    return (mid >= 0 && mid <= view) || (from < view / 2 && from + size > view / 2)
  }
  return boxes.filter(
    (b) => !seen(v.ox + b.x * v.z, b.w * v.z, W) || !seen(v.oy + b.y * v.z, b.h * v.z, H)
  ).length
}
const side = (s: Sprite): number[] => (s.near ? deep.near : deep.far)
/** Top centre of a name tag, and the widest it may be before it reaches a neighbour: on the table top for the far side, below the cook for the near one. */
export const tagSpot = (s: Sprite): { x: number; y: number; max: number } => ({
  x: s.x,
  y: s.y - side(s)[1] + (s.near ? deep.tag.near : deep.tag.far),
  max: deep.tag.width
})

/** The clickable cook, from hat to name tag. */
export function cookBox(s: Sprite): Box {
  const y = s.y - side(s)[1] + deep.box[s.near ? 'near' : s.role === 'chef' ? 'chef' : 'far']
  return { x: s.x - deep.box.w / 2, y, w: deep.box.w, h: tagSpot(s).y - y }
}

/** Everything Fit must show of a row: from the sign to the table's end, tall hat to near name tags. */
export function rowBox(r: Row): Box {
  const x = r.x + deep.sign.at[0]
  return { x, y: r.y + deep.top, w: tableEnd(r) + deep.right - x, h: deep.bottom - deep.top }
}

/** Screen pixels per art pixel for Fit and the first view: always whole, and a cook is as large on a scaled screen as on a normal one. */
export const zoomSteps = (dpr: number): { min: number; fit: number } => ({
  min: Math.max(2, Math.round(2 * dpr)),
  fit: Math.max(3, Math.round(3 * dpr)) // as far as Fit ever goes on its own
})

/** How far the owner may zoom: the whole kitchen as a small picture, up to one cook filling the window. */
export const ZOOM = { min: 0.25, max: 16 }
/** The owner's next step: about a tenth, but every whole size is a stop, since pixel art is sharpest there. */
export function zoomBy(z: number, by: 1 | -1): number {
  const next = by > 0 ? z * 1.1 : z / 1.1
  const whole = by > 0 ? Math.floor(z) + 1 : Math.ceil(z) - 1
  // one that would land just short of a whole size goes all the way, or the step after it would hardly show
  const stop = by > 0 ? next * 1.05 >= whole : next / 1.05 <= whole
  return Math.min(ZOOM.max, Math.max(ZOOM.min, stop ? whole : next))
}

const TAG_MIN = 96 // CSS pixels: a narrower tag holds no readable name
/** The width for a name tag with `max` art pixels of room; 0 hides it. A waiting cook always keeps its tag. */
export function tagWidth(max: number, z: number, dpr: number, waiting: boolean): number {
  const w = Math.floor((max * z) / dpr)
  return w >= TAG_MIN ? w : waiting ? 160 : 0
}

/** The step for Fit: the largest at which the whole room is in view, back wall and tables together, else the smallest. */
export function fitStep(roomW: number, roomH: number, viewW: number, viewH: number, dpr: number): number {
  const { min, fit } = zoomSteps(dpr)
  return Math.max(min, Math.min(fit, Math.floor(Math.min(viewW / roomW, viewH / roomH))))
}

/** Where the wheel zooms: a screen point, the art under it, and the view the last step left. */
export type Anchor = { px: number; py: number; ax: number; ay: number; z: number; ox: number; oy: number }
/** The held anchor while the mouse and the view are as it left them, else a new one. A centred room cannot
 * keep the point under the mouse, so aiming afresh at each step would drift away from what was aimed at. */
export function anchorAt(
  held: Anchor | undefined,
  px: number,
  py: number,
  view: { z: number; ox: number; oy: number }
): Anchor {
  const { z, ox, oy } = view
  const same = held && held.z === z && held.ox === ox && held.oy === oy
  return same && Math.hypot(px - held.px, py - held.py) < 5
    ? held
    : { px, py, ax: (px - ox) / z, ay: (py - oy) / z, z, ox, oy }
}

const PAD = 12
/** The largest step that shows every box, and the art point for the view's top left. Where not even the smallest does, start at `need`. */
export function fitView(
  boxes: Box[],
  need: Box | undefined,
  viewW: number,
  viewH: number,
  min: number,
  max: number
): { z: number; x: number; y: number } {
  const x0 = Math.min(...boxes.map((b) => b.x)) - PAD,
    x1 = Math.max(...boxes.map((b) => b.x + b.w)) + PAD
  const y0 = Math.min(...boxes.map((b) => b.y)) - PAD,
    y1 = Math.max(...boxes.map((b) => b.y + b.h)) + PAD
  let z = min
  while (z < max && (x1 - x0) * (z + 1) <= viewW && (y1 - y0) * (z + 1) <= viewH) z++
  const w = viewW / z,
    h = viewH / z
  return {
    z,
    x: x1 - x0 <= w ? (x0 + x1 - w) / 2 : need ? need.x + need.w / 2 - w / 2 : 0,
    y: y1 - y0 <= h ? y1 - h : need ? need.y + need.h / 2 - h / 2 : 0 // spare height goes to the back wall, not the floor
  }
}

const letters = new Intl.Segmenter()
/** What a reader sees as letters: an emoji with its parts is one. */
export const graphemes = (t: string): string[] => Array.from(letters.segment(t), (s) => s.segment)

/** Letter sizes on the sign, in art pixels. The first is the large one, on two lines at most; 8 is 16 CSS px at Fit's smallest zoom. */
const SIGN_SIZES = [17.5, 15, 12.5, 11, 10, 9, 8]
const SIGN_HIGH = 31 // inside the board's frame; lines are 0.8 of the size apart

/**
 * A session name on the sign, in the largest letters that fit it whole: broken at spaces, on up to three lines.
 * Only a name that fits in no size that way has a word broken, and only one too long even then ends in "…".
 */
export function signLines(name: string, measure: (t: string, size: number) => number): { size: number; lines: string[] } {
  const max = deep.sign.maxW + 0.01 // letters of 3.2 add up to a hair over
  const words = name.split(' ').filter(Boolean)
  const wrap = (size: number, split: boolean): string[] => {
    const lines: string[] = []
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (measure(next, size) <= max) {
        line = next
        continue
      }
      if (line) lines.push(line)
      line = word
      while (split && measure(line, size) > max) {
        const rest = graphemes(line)
        let head = rest.shift()!
        while (rest.length && measure(head + rest[0], size) <= max) head += rest.shift()
        lines.push(head)
        line = rest.join('')
      }
    }
    return line ? [...lines, line] : lines
  }
  for (const split of [false, true])
    for (const size of SIGN_SIZES) {
      const lines = wrap(size, split)
      if (lines.length <= (size === SIGN_SIZES[0] ? 2 : 3) && lines.length * size * 0.8 <= SIGN_HIGH && lines.every((l) => measure(l, size) <= max)) return { size, lines }
    }
  const size = SIGN_SIZES.at(-1)!
  const lines = wrap(size, true)
  const last = graphemes(lines.slice(2).join(' '))
  while (last.length && measure(last.join('').trimEnd() + '…', size) > max) last.pop()
  return { size, lines: [...lines.slice(0, 2), last.join('').trimEnd() + '…'] }
}
