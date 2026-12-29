import { ART } from './kitchen-model'

export interface Glow {
  kind: 'oven' | 'window' | 'table'
  x: number
  y: number
}
interface Ramp {
  colors: string[]
  gain: number
  lift: number
  calm: number
  max: number
}

const rgb = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))

/** The wall and floor paint, as RGBA. The same formulas as background() in tools/art/kitchen.py; every number not here is in kitchen.json. */
export function paintRoom(w: number, h: number, glows: Glow[]): Uint8ClampedArray<ArrayBuffer> {
  const { wallH, floor, planks, tiles, trim, glow, bayer } = ART.room
  const light = new Float64Array(w * h).fill(glow.base)
  for (const g of glows) {
    const s = glow[g.kind]
    const cx = g.x + s.dx,
      cy = g.y + s.dy
    for (let y = Math.max(0, Math.floor(cy - s.ry)); y < Math.min(h, cy + s.ry); y++)
      for (let x = Math.max(0, Math.floor(cx - s.rx)); x < Math.min(w, cx + s.rx); x++)
        light[y * w + x] += s.power * Math.max(0, 1 - Math.hypot((x - cx) / s.rx, (y - cy) / s.ry))
  }
  const px = new Uint8ClampedArray(w * h * 4)
  const ramps = new Map<Ramp, number[][]>()
  const shade = (t: number, r: Ramp, x: number, y: number): number[] => {
    let colors = ramps.get(r)
    if (!colors) ramps.set(r, (colors = r.colors.map(rgb)))
    const p = Math.min(r.max, Math.max(0, t * r.gain + r.lift)) * (colors.length - 1)
    const i = Math.floor(p)
    const up =
      Math.min(0.999, Math.max(0, (p - i - 0.5) * r.calm + 0.5)) > bayer[y % 4][x % 4] / 16 + 1 / 32
    return colors[Math.min(i + (up ? 1 : 0), colors.length - 1)]
  }
  const grout = rgb(floor.grout),
    seam = rgb(planks.seam),
    tileGrout = rgb(tiles.grout)
  const rails = new Map(trim.map(([y, c]) => [y as number, rgb(c as string)]))
  const [fw, fh] = floor.tile,
    n = planks.tile,
    [tw, th] = tiles.tile
  const paint = (x: number, y: number): number[] => {
    const t = light[y * w + x]
    if (y >= wallH) {
      const fy = y - wallH,
        col = Math.floor(x / fw),
        row = Math.floor(fy / fh),
        ix = x % fw,
        iy = fy % fh
      if (ix === 0 || iy === 0) return grout
      const wear = (((col * 73 + row * 151) % 17) - 8) * floor.wear
      const edge =
        (ix === 1 || iy === 1 ? floor.litEdge : 0) +
        (ix === fw - 1 || iy === fh - 1 ? floor.darkEdge : 0)
      const wall = glow.wallShade.power * Math.max(0, 1 - fy / glow.wallShade.ry)
      return shade(t + wear + edge - wall, (col + row) % 2 === 0 ? floor.dark : floor.light, x, y)
    }
    const rail = rails.get(y)
    if (rail) return rail
    if (y < tiles.y) {
      if (x % n === 0) return seam
      return shade(
        t +
          ((x % n === 1 ? planks.litEdge : 0) +
            (((Math.floor(x / n) * 37) % 5) - 2) * planks.wear) /
            planks.ramp.gain,
        planks.ramp,
        x,
        y
      )
    }
    const by = y - tiles.y,
      bx = x + ((Math.floor(by / th) % 2) * tw) / 2 // every other row half a brick along
    if (by % th === 0 || bx % tw === 0) return tileGrout
    return shade(t + (by % th === 1 ? tiles.litEdge / tiles.ramp.gain : 0), tiles.ramp, x, y)
  }
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0; x < w; x++, o += 4) {
      const c = paint(x, y)
      px[o] = c[0]
      px[o + 1] = c[1]
      px[o + 2] = c[2]
      px[o + 3] = 255
    }
  return px
}
