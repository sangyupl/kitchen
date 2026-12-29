export interface Cam { x: number; y: number; k: number }

const clampK = (k: number): number => Math.min(3, Math.max(0.1, k))

/** Screen point -> world point. */
export const toWorld = (c: Cam, sx: number, sy: number): { x: number; y: number } => ({ x: (sx - c.x) / c.k, y: (sy - c.y) / c.k })

/** Zoom by factor keeping the world point under (sx, sy) still. */
export function zoomAt(c: Cam, sx: number, sy: number, factor: number): Cam {
  const k = clampK(c.k * factor)
  const w = toWorld(c, sx, sy)
  return { x: sx - w.x * k, y: sy - w.y * k, k }
}
