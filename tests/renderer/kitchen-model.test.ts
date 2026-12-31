import { describe, it, expect } from 'vitest'
import {
  ART,
  anchorAt,
  armsName,
  bodyName,
  cookBox,
  cooksOut,
  followRows,
  fitStep,
  fitView,
  kitchenScene,
  rowBox,
  signLines,
  tagSpot,
  tagWidth,
  WALK_MS,
  walkAt,
  zoomBy,
  zoomSteps,
  type Scene
} from '../../src/renderer/kitchen-model'
import { mapNodes } from '../../src/renderer/map-model'
import { ACTION_LABEL, type Action } from '../../src/renderer/cook-action'
import { COMPANY, HAT, type Company } from '../../src/shared/kitchen'
import type { Agent } from '../../src/shared/types'

const NOW = 10_000_000
const mk = (id: string, o: Partial<Agent> = {}): Agent => ({
  id,
  kind: 'launched',
  steerable: true,
  title: id,
  tab: 't',
  status: 'running',
  filePath: '',
  lastActivity: NOW,
  ...o
})
const sub = (id: string, parentId: string, o: Partial<Agent> = {}): Agent =>
  mk(id, { kind: 'subagent', parentId, ...o })
const crew = (s: string, n: number): Agent[] => [
  mk(s),
  ...Array.from({ length: n }, (_, i) => sub(`${s}/${i}`, s))
]
const scene = (agents: Agent[], prev: Scene | undefined, t: number, reduced = false): Scene =>
  kitchenScene(mapNodes(agents, t), prev, t, reduced)
const places = (s: Scene, row = 0): Record<string, number> =>
  Object.fromEntries(s.rows[row].cooks.map((c) => [c.id, c.slot]))

describe('kitchenScene', () => {
  it('the head chef is far side, first; helpers go near, far, near to the right, nested ones too', () => {
    const s = scene([mk('s'), sub('s/a', 's'), sub('s/b', 's/a'), sub('s/c', 's')], undefined, NOW, true)
    const [r] = s.rows
    expect(r.chef).toMatchObject({ slot: 0, near: false, x: r.x + 33, y: r.y + 18 })
    expect(r.cooks.map((c) => [c.slot, c.near, c.x - r.x, c.y - r.y])).toEqual([
      [1, true, 66, 84],
      [2, false, 99, 18],
      [3, true, 132, 84]
    ])
    expect(r.steps).toBe(5) // as long as the last taken place needs
  })

  it('a new cook walks in from the door and reaches its place after WALK_MS', () => {
    const agents = [mk('s'), sub('s/a', 's')]
    const s0 = scene(agents, undefined, NOW)
    const cook = s0.rows[0].cooks[0]
    expect(cook).toMatchObject({ id: 's/a', state: 'walk-in', since: NOW })
    expect(walkAt(cook, 400, NOW)).toEqual({ x: 400, y: 124 })
    expect(walkAt(cook, 400, NOW + WALK_MS)).toEqual({ x: cook.x, y: cook.y })
    expect(scene(agents, s0, NOW + WALK_MS - 1).rows[0].cooks[0].state).toBe('walk-in')
    expect(scene(agents, s0, NOW + WALK_MS).rows[0].cooks[0].state).toBe('work')
  })

  it('a walk never crosses a table and stays behind the cooks of its side', () => {
    const s = scene([...crew('a', 5), ...crew('b', 5)], undefined, NOW)
    const [, row] = s.rows
    for (const c of row.cooks) {
      for (let t = 0; t <= WALK_MS; t += 25) {
        const p = walkAt(c, 100, NOW + t)
        for (const r of s.rows) {
          if (p.x >= c.aisle || p.y <= 124) continue // the back wall and the floor beside the tables
          const inTable = p.y > r.y + 18 && p.y < r.y + 78 && p.x < r.x + r.steps * 33
          expect(inTable).toBe(false)
        }
        if (p.x !== c.x && p.x < c.aisle && p.y > 124) expect(p.y).toBeLessThan(c.y)
      }
    }
    expect(s.rows[0].cooks[0].aisle).toBeGreaterThan(Math.max(...s.rows.map((r) => r.x + r.steps * 33 + 6 + 17)))
  })

  it('places are kept; a leaving cook holds its place until it is out; the table shrinks from the right', () => {
    const live = crew('s', 4)
    const s0 = scene(live, undefined, NOW, true)
    const s1 = scene(live, scene(live, undefined, NOW), NOW + WALK_MS)
    const left = live.map((a) => (a.id === 's/1' || a.id === 's/3' ? { ...a, status: 'done' as const } : a))
    const t = NOW + WALK_MS + 1000
    const out = scene([...left, sub('s/new', 's')], s1, t)
    expect(places(out)).toMatchObject({ 's/0': 1, 's/2': 3, 's/1': 2, 's/3': 4, 's/new': 5 })
    const gone = scene([...left, sub('s/new', 's')], out, t + WALK_MS)
    expect(places(gone)).toEqual({ 's/0': 1, 's/2': 3, 's/new': 5 })
    expect(places(scene([...left, sub('s/new', 's'), sub('s/next', 's')], gone, t + WALK_MS))['s/next']).toBe(2)
    expect(scene(left, gone, t + WALK_MS, true).rows[0].steps).toBe(5)
    expect(scene(live.slice(0, 2), s0, NOW, true).rows[0].steps).toBe(3)
    // a status change moves nobody
    const idle = live.map((a) => (a.id === 's/2' ? { ...a, status: 'needs-you' as const } : a))
    expect(places(scene(idle, s0, NOW, true))).toEqual(places(s0))
  })

  it('a finished cook walks out and is gone after WALK_MS; with reduced motion it is gone at once', () => {
    const live = [mk('s'), sub('s/a', 's')]
    const s1 = scene(live, scene(live, undefined, NOW), NOW + WALK_MS)
    const done = [mk('s'), sub('s/a', 's', { status: 'done' })]
    const t = NOW + WALK_MS + 1000
    const out = scene(done, s1, t)
    expect(out.rows[0].cooks[0]).toMatchObject({ state: 'walk-out', since: t })
    expect(scene(done, out, t + WALK_MS - 1).rows[0].cooks).toHaveLength(1)
    expect(scene(done, out, t + WALK_MS).rows[0].cooks).toHaveLength(0)
    expect(scene(done, s1, t, true).rows[0].cooks).toHaveLength(0)
  })

  it('a new head chef walks in too', () => {
    const s0 = scene([mk('s')], undefined, NOW)
    expect(s0.rows[0].chef?.state).toBe('walk-in')
    expect(scene([mk('s')], s0, NOW + WALK_MS).rows[0].chef?.state).toBe('work')
  })

  it('while settling nobody new walks in, but cooks still walk out and finish a walk they began', () => {
    const agents = [mk('s'), sub('s/a', 's')]
    const settle = (a: Agent[], prev: Scene | undefined, t: number): Scene => kitchenScene(mapNodes(a, t), prev, t, false, true)
    expect(settle(agents, undefined, NOW).rows[0].cooks[0].state).toBe('work')
    const walking = scene(agents, undefined, NOW)
    expect(settle(agents, walking, NOW + 100).rows[0].cooks[0].state).toBe('walk-in')
    const done = [mk('s'), sub('s/a', 's', { status: 'done' })]
    expect(settle(done, settle(agents, undefined, NOW), NOW + 100).rows[0].cooks[0].state).toBe('walk-out')
  })

  it('one row per session, oldest on top, a new one below; rows move up once a session has walked out', () => {
    const a = [mk('a', { startedAt: 2 })],
      b = [mk('b', { startedAt: 1 })]
    const s0 = scene([...a, ...b], undefined, NOW, true)
    expect(s0.rows.map((r) => r.sessionId)).toEqual(['b', 'a'])
    const s1 = scene([mk('c', { startedAt: 0 }), ...a, ...b], scene([...a, ...b], undefined, NOW), NOW + WALK_MS)
    expect(s1.rows.map((r) => [r.sessionId, r.y])).toEqual([['b', 140], ['a', 271], ['c', 402]])
    const done = [mk('c'), ...a, mk('b', { status: 'done' })]
    const out = scene(done, s1, NOW + 2 * WALK_MS)
    expect(out.rows.map((r) => r.sessionId)).toEqual(['b', 'a', 'c'])
    expect(out.rows[0].chef).toBeUndefined()
    expect(out.rows[0].cooks[0]).toMatchObject({ id: 'b', role: 'chef', slot: 0, state: 'walk-out' })
    const after = scene(done, out, NOW + 3 * WALK_MS)
    expect(after.rows.map((r) => [r.sessionId, r.y])).toEqual([['a', 140], ['c', 271]])
    expect(after.rows[1].cooks).toEqual([])
    expect(after.rows[1].chef).toMatchObject({ y: 289 })
  })

  it('a table that grows or shrinks does not move the route of a cook already on its way', () => {
    const s0 = scene(crew('s', 14), undefined, NOW)
    const cook = s0.rows[0].cooks[0]
    const at = walkAt(cook, 700, NOW + 1000)
    for (const n of [15, 2]) {
      const next = scene(crew('s', n), s0, NOW + 1000)
      expect(walkAt(next.rows[0].cooks.find((c) => c.id === cook.id)!, 700, NOW + 1000)).toEqual(at)
    }
    // one more may join before a table reaches the floor somebody is walking down
    expect(cook.aisle).toBeGreaterThan(s0.rows[0].x + (s0.rows[0].steps + 1) * 33 + 6 + 17)
  })

  it('a cook that comes from another table takes the first free place at the new one', () => {
    const two = [...crew('a', 9), mk('b')]
    const s0 = scene(two, undefined, NOW, true)
    const moved = two.map((a) => (a.id === 'a/8' ? { ...a, parentId: 'b' } : a))
    const s1 = scene(moved, s0, NOW, true)
    expect(s1.rows[1].cooks.map((c) => c.slot)).toEqual([1])
    expect(s1.rows[1].steps).toBe(3)
  })

  it('while settling, rows go by start time, whatever batch a session came in', () => {
    const late = mk('late', { startedAt: 9 }),
      early = mk('early', { startedAt: 1 })
    const s0 = scene([late], undefined, NOW, true)
    expect(kitchenScene(mapNodes([late, early], NOW), s0, NOW, true, true).rows.map((r) => r.sessionId)).toEqual(['early', 'late'])
    expect(scene([late, early], s0, NOW, true).rows.map((r) => r.sessionId)).toEqual(['late', 'early'])
  })

  it('coming back to the view does not swap the tables', () => {
    const late = mk('late', { startedAt: 9 }),
      early = mk('early', { startedAt: 1 })
    const s0 = scene([late], undefined, NOW, true)
    const back = kitchenScene(mapNodes([late, early], NOW), s0, NOW, true, true, false)
    expect(back.rows.map((r) => r.sessionId)).toEqual(['late', 'early'])
  })

  it('the view follows the row in its middle', () => {
    const three = [mk('a'), mk('b'), mk('c')]
    const s0 = scene(three, undefined, NOW, true)
    const s1 = scene(three.slice(1), s0, NOW, true)
    expect(followRows(s0.rows, s1.rows, s0.rows[2].y + 30)).toBe(-131)
    expect(followRows(s0.rows, s1.rows, 5000)).toBe(-131) // below everything: the nearest row
    expect(followRows(s0.rows, s1.rows, s0.rows[0].y)).toBe(0) // the row looked at is the one that ended
    expect(followRows([], s1.rows, 300)).toBe(0)
  })

  it('Fit keeps sign, hats and tags of each', () => {
    const s = scene([...crew('a', 6), ...crew('b', 1)], undefined, NOW, true)
    for (const r of s.rows)
      for (const c of [r.chef!, ...r.cooks]) {
        const box = cookBox(c),
          all = rowBox(r),
          tag = tagSpot(c)
        expect(box.y).toBeGreaterThanOrEqual(all.y)
        expect(tag.y + 18).toBeLessThanOrEqual(all.y + all.h)
        expect(tag.x - tag.max / 2).toBeGreaterThanOrEqual(all.x)
        expect(tag.x + tag.max / 2).toBeLessThanOrEqual(all.x + all.w)
        expect(box.x + box.w).toBeLessThanOrEqual(s.width)
      }
  })
})

it('every picture the app can ask for is in the sheet', () => {
  const missing = new Set<string>()
  const need = (n: string): void => void (n in ART.sprites || missing.add(n))
  for (const co of Object.keys(COMPANY) as Company[])
    for (let face = 0; face < 16; face++) {
      need(`near-torso/${co}/${face}`)
      for (const hat of Object.values(HAT))
        for (const eyes of ['open', 'blink']) need(`near-head/${hat}/${face}/${eyes}`)
      for (const hat of Object.values(HAT))
        for (const blink of [true, false]) need(bodyName(co, hat, face, blink))
      for (let f = 0; f < 8; f++) {
        for (const a of Object.keys(ACTION_LABEL) as Action[]) {
          need(armsName('do', a, co, face, f))
          if (a === 'leave') continue // a leaving cook is on its way, seen from the front
          need(armsName('near', a, co, face, f))
          need(`near-prop/${a}/${f}`)
        }
        for (const a of ['call', 'leave'] as Action[]) need(armsName('stand', a, co, face, f))
        need(armsName('walk', 'stir', co, face, f))
      }
    }
  for (const n of ['left', 'mid', 'right', 'cloth', 'sign']) need(`deep/${n}`)
  for (let f = 0; f < 8; f++)
    for (const b of ['call', 'wait', 'near-call', 'near-wait']) need(`bubble/${b}/${f}`)
  expect([...missing]).toEqual([])
})

it('zoom is whole and never under two steps at normal scaling', () => {
  expect([1, 1.25, 1.5, 2].map((d) => zoomSteps(d).min)).toEqual([2, 3, 3, 4])
  expect([1, 1.25, 1.5, 2].map((d) => zoomSteps(d).fit)).toEqual([3, 4, 5, 6])
})

it('the owner zooms from a quarter pixel to 16 in small steps, stopping at every whole size', () => {
  const run = (from: number, by: 1 | -1): number[] => {
    const out = [from]
    while (zoomBy(out.at(-1)!, by) !== out.at(-1)) out.push(zoomBy(out.at(-1)!, by))
    return out
  }
  for (const steps of [run(0.25, 1), run(16, -1).reverse()]) {
    expect([steps[0], steps.at(-1)]).toEqual([0.25, 16])
    expect(steps.filter(Number.isInteger)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
    for (const [i, z] of steps.slice(1).entries()) {
      expect(z / steps[i]).toBeGreaterThan(1.03)
      expect(z / steps[i]).toBeLessThan(1.16)
    }
  }
})

it('name tags hide once they no longer fit, but a waiting cook keeps its tag', () => {
  expect(tagWidth(64, 2, 1, false)).toBe(128) // today's smallest step is unchanged
  expect(tagWidth(64, 4, 2, false)).toBe(128)
  expect(tagWidth(64, 1, 1, false)).toBe(0)
  expect(tagWidth(108, 0.25, 1, false)).toBe(0)
  expect(tagWidth(64, 0.25, 1, true)).toBeGreaterThanOrEqual(128)
})

it('Fit stops where the whole room would leave the view', () => {
  const at = (w: number, h: number): number => fitStep(560, 370, w, h, 1)
  expect([at(1128, 782), at(648, 782), at(1648, 1012), at(1700, 1140), at(4000, 3000)]).toEqual([2, 2, 2, 3, 3])
})

it('Fit takes the largest step that shows every cook, else the smallest, at whoever needs the owner', () => {
  const box = (x: number, y: number): { x: number; y: number; w: number; h: number } => ({
    x,
    y,
    w: 40,
    h: 60
  })
  const near = [box(60, 150), box(200, 150)]
  expect(fitView(near, undefined, 1100, 800, 2, 5).z).toBe(5)
  expect(fitView(near, undefined, 700, 800, 2, 5).z).toBe(3)
  const far = [...near, box(1500, 900)]
  expect(fitView(far, undefined, 700, 800, 2, 5)).toEqual({ z: 2, x: 0, y: 0 })
  expect(fitView(far, far[2], 700, 800, 2, 5)).toEqual({ z: 2, x: 1520 - 175, y: 930 - 200 })
})

it('name tags at their widest never touch a face or another tag', () => {
  const s = scene(
    ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((id, i) => crew(id, i === 1 ? 11 : 4)),
    undefined,
    NOW,
    true
  )
  type R = { id: string; x: number; y: number; w: number; h: number }
  const all = s.rows.flatMap((r) => [r.chef!, ...r.cooks])
  const tags = all.map((c): R => {
    const t = tagSpot(c)
    return { id: c.id, x: t.x - t.max / 2, y: t.y, w: t.max, h: 17 }
  })
  // hat to chin: a near cook's head starts below the far tag
  const faces = all.map((c): R => ({ id: c.id, ...cookBox(c), h: c.near ? 30 : 40 }))
  const hits = tags.flatMap((t) =>
    [...tags.filter((o) => o !== t), ...faces]
      .filter((o) => t.x < o.x + o.w && o.x < t.x + t.w && t.y < o.y + o.h && o.y < t.y + t.h)
      .map((o) => [t.id, o.id])
  )
  expect(hits).toEqual([])
})

describe('signLines: the whole name on the sign, in the largest letters that fit it', () => {
  // VT323: every letter is 0.4 of the size wide, a space is narrower
  const measure = (t: string, size: number): number => [...t].reduce((w, c) => w + (c === ' ' ? 4 / 17.5 : 0.4) * size, 0)
  const whole = (name: string): { size: number; lines: string[] } => {
    const s = signLines(name, measure)
    expect(s.lines.join('').replace(/ /g, '')).toBe(name.replace(/ /g, ''))
    expect(s.lines.length).toBeLessThanOrEqual(3)
    expect(s.lines.length * s.size * 0.8).toBeLessThanOrEqual(31) // inside the frame
    for (const l of s.lines) expect(measure(l, s.size)).toBeLessThanOrEqual(64.01)
    return s
  }
  it('a short name stays large', () => {
    expect(signLines('Website', measure)).toEqual({ size: 17.5, lines: ['Website'] })
    expect(signLines('agent walls', measure)).toEqual({ size: 17.5, lines: ['agent', 'walls'] })
  })
  it('27 and 37 letters fit whole, smaller the longer; 60 only when its words break well, as these do', () => {
    const sizes = ['Rewrite the booking control', 'Rewrite the whole booking controller!', 'Make the kitchen show every session name in full on its sign'].map((n) => whole(n).size)
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a))
    expect(sizes.at(-1)).toBeGreaterThanOrEqual(8)
  })
  it('one very long word is broken', () => {
    expect(whole('Supercalifragilisticexpialidocious').lines.length).toBeGreaterThan(1)
  })
  it('too long even for the smallest letters: cut with "…", never inside a letter', () => {
    const { size, lines } = signLines('very long name '.repeat(10).trim(), measure)
    expect([size, lines.length]).toEqual([8, 3])
    expect(lines[2].endsWith('…')).toBe(true)
    for (const l of lines) expect(measure(l, size)).toBeLessThanOrEqual(64.01)
    expect(signLines('👩‍🍳'.repeat(90), measure).lines.at(-1)).toMatch(/^(👩‍🍳)+…$/)
  })
})

describe('anchorAt', () => {
  it('holds the art point until the mouse or the view moves', () => {
    const a = anchorAt(undefined, 100, 60, { z: 0.25, ox: 40, oy: 20 })
    expect([a.ax, a.ay]).toEqual([240, 160])
    const held = { ...a, z: 0.5, ox: 30, oy: 10 } // the step left the point elsewhere: the room is centred
    expect(anchorAt(held, 102, 60, held)).toBe(held)
    expect(anchorAt(held, 120, 60, held).ax).toBe(180)
    expect(anchorAt(held, 100, 60, { z: 0.5, ox: 0, oy: 10 }).ax).toBe(200) // dragged, fitted or moved by itself
  })
})

it('cooks whose middle is outside the view are counted, not tables', () => {
  const [r] = scene(crew('s', 12), undefined, NOW, true).rows
  const boxes = [r.chef!, ...r.cooks].map(cookBox)
  const view = { z: 2, ox: 0, oy: 0 }
  expect(cooksOut(boxes, view, 2000, 800)).toBe(0)
  expect(cooksOut(boxes, view, 700, 800)).toBe(boxes.filter((b) => (b.x + b.w / 2) * 2 > 700).length)
  expect(cooksOut(boxes, view, 700, 800)).toBeGreaterThan(3)
  // zoomed until one cook is larger than the view, that cook is not out of view
  expect(cooksOut([boxes[0]], { z: 40, ox: -boxes[0].x * 40 - 700, oy: -boxes[0].y * 40 - 500 }, 100, 100)).toBe(0)
})
