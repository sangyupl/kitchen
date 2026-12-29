import type os from 'node:os'

const clamp = (n: number): number => Math.min(100, Math.max(0, n))

/** Busy share of all cores between two os.cpus() samples, 0-100. */
export function cpuPercent(prev: os.CpuInfo[], next: os.CpuInfo[]): number {
  let total = 0
  let idle = 0
  next.forEach((c, i) => {
    const p = prev[i]
    if (!p) return
    const sum = (t: os.CpuInfo['times']): number => t.user + t.nice + t.sys + t.idle + t.irq
    total += sum(c.times) - sum(p.times)
    idle += c.times.idle - p.times.idle
  })
  return total > 0 ? clamp(100 * (1 - idle / total)) : 0
}

export const ramPercent = (total: number, free: number): number => (total > 0 ? clamp((100 * (total - free)) / total) : 0)

export { hot } from '../shared/hot'
