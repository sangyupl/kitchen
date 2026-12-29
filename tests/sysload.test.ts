import { describe, it, expect } from 'vitest'
import type os from 'node:os'
import { cpuPercent, ramPercent, hot } from '../src/main/sysload'

const cpu = (idle: number, busy: number): os.CpuInfo => ({
  model: '', speed: 0, times: { user: busy, nice: 0, sys: 0, idle, irq: 0 }
})

describe('cpuPercent', () => {
  it('is the busy share of all cores between two samples', () => {
    const prev = [cpu(100, 100), cpu(100, 100)]
    const next = [cpu(160, 140), cpu(190, 110)] // core 1: 60 idle, 40 busy; core 2: 90 idle, 10 busy
    expect(cpuPercent(prev, next)).toBe(25)
  })
  it('equal samples -> 0', () => expect(cpuPercent([cpu(5, 5)], [cpu(5, 5)])).toBe(0))
  it('stays within 0-100', () => {
    expect(cpuPercent([cpu(100, 0)], [cpu(50, 0)])).toBe(0) // counters went backwards
    expect(cpuPercent([cpu(0, 0)], [cpu(0, 50)])).toBe(100)
  })
})

describe('ramPercent', () => {
  it('is the used share', () => {
    expect(ramPercent(1000, 250)).toBe(75)
    expect(ramPercent(1000, 1000)).toBe(0)
  })
  it('no total -> 0', () => expect(ramPercent(0, 0)).toBe(0))
})

describe('hot', () => {
  it('needs the last 5 samples all above the limit', () => {
    expect(hot([95, 95, 95, 95])).toBe(false)
    expect(hot([95, 95, 95, 95, 95])).toBe(true)
    expect(hot([10, 95, 95, 95, 95, 95])).toBe(true)
  })
  it('one dip resets it', () => {
    expect(hot([95, 95, 90, 95, 95])).toBe(false) // exactly the limit is not above it
    expect(hot([95, 95, 95, 95, 95, 40])).toBe(false)
  })
})
