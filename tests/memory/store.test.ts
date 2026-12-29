import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openMemory } from '../../src/main/memory/store'

const tmp = (): string => join(mkdtempSync(join(tmpdir(), 'kitchen-mem-')), 'm.db')

describe('memory store', () => {
  it('writes, searches by words, keeps namespaces apart but includes global', () => {
    const s = openMemory(tmp())
    s.write({ namespace: 'a', kind: 'decision', text: 'use tabs for indent' })
    s.write({ namespace: 'b', kind: 'learning', text: 'tabs break the build' })
    s.write({ namespace: 'global', kind: 'convention', text: 'tabs are banned' })
    expect(s.search({ query: 'tabs' }).length).toBe(3)
    expect(s.search({ query: 'tabs indent' }).map((r) => r.namespace)).toEqual(['a'])
    expect(s.search({ query: 'tabs', namespace: 'A' }).map((r) => r.namespace)).toEqual(['global', 'a'])
    expect(s.forget(1)).toBe(true)
    expect(s.forget(1)).toBe(false)
    s.close()
  })
  it('treats % and _ in a query literally', () => {
    const s = openMemory(tmp())
    s.write({ namespace: 'a', kind: 'learning', text: '100% done' })
    s.write({ namespace: 'a', kind: 'learning', text: '100 done' })
    expect(s.search({ query: '100%' }).map((r) => r.text)).toEqual(['100% done'])
    s.close()
  })
  it('two connections writing interleaved both land, no lock error', () => {
    const f = tmp()
    const a = openMemory(f)
    const b = openMemory(f)
    for (let i = 0; i < 50; i++) {
      a.write({ namespace: 'x', kind: 'learning', text: 'a' + i })
      b.write({ namespace: 'x', kind: 'learning', text: 'b' + i })
    }
    expect(a.search({ query: '', limit: 100 }).length).toBe(100)
    a.close()
    b.close()
  })
  it('creates a missing folder', () => {
    const s = openMemory(join(mkdtempSync(join(tmpdir(), 'kitchen-mem-')), 'new', 'dir', 'm.db'))
    expect(s.search({ query: '' })).toEqual([])
    s.close()
  })
  it('rejects bad kind, empty or over-long text, bad namespace', () => {
    const s = openMemory(tmp())
    const ok = { namespace: 'a', kind: 'decision' as const, text: 'x' }
    expect(() => s.write({ ...ok, kind: 'rant' as never })).toThrow()
    expect(() => s.write({ ...ok, text: '   ' })).toThrow()
    expect(() => s.write({ ...ok, text: 'x'.repeat(2001) })).toThrow()
    expect(() => s.write({ ...ok, namespace: 'bad/ns' })).toThrow()
    expect(() => s.write({ ...ok, namespace: '' })).toThrow()
    s.close()
  })
})
