import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dataDir } from '../src/shared/data-dir.mjs'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'kitchen-'))

describe('dataDir', () => {
  it('copies the old Fishbowl folder once, leaves it in place, skips endpoint.json', () => {
    const t = tmp()
    mkdirSync(join(t, 'Fishbowl'))
    writeFileSync(join(t, 'Fishbowl', 'config.json'), '{}')
    writeFileSync(join(t, 'Fishbowl', 'endpoint.json'), '{}')
    expect(dataDir(t)).toBe(join(t, 'Kitchen'))
    expect(existsSync(join(t, 'Kitchen', 'config.json'))).toBe(true)
    expect(existsSync(join(t, 'Kitchen', 'endpoint.json'))).toBe(false)
    expect(existsSync(join(t, 'Fishbowl', 'config.json'))).toBe(true)
  })
  it('is KITCHEN_DIR when that is set, with nothing copied', () => {
    const t = tmp()
    mkdirSync(join(t, 'Fishbowl'))
    process.env.KITCHEN_DIR = join(t, 'tryout')
    try {
      expect(dataDir(t)).toBe(join(t, 'tryout'))
      expect(existsSync(join(t, 'tryout'))).toBe(false)
    } finally {
      delete process.env.KITCHEN_DIR
    }
  })
  it('does not copy when Kitchen already exists', () => {
    const t = tmp()
    mkdirSync(join(t, 'Kitchen'))
    writeFileSync(join(t, 'Kitchen', 'a.json'), '{}')
    mkdirSync(join(t, 'Fishbowl'))
    writeFileSync(join(t, 'Fishbowl', 'b.json'), '{}')
    dataDir(t)
    expect(existsSync(join(t, 'Kitchen', 'b.json'))).toBe(false)
  })
})
