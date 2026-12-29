import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { watchRoots, type WatchEvent } from '../../src/main/watch/watcher'

let dir: string
let stop: (() => void) | undefined
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-'))
})
afterEach(() => {
  stop?.()
  stop = undefined
  fs.rmSync(dir, { recursive: true, force: true })
})

const until = async (f: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50))
}

it('watcher_sees_session_and_subagent', async () => {
  const events: WatchEvent[] = []
  stop = watchRoots([dir, path.join(dir, 'missing')], (e) => events.push(e))
  const sid = '11111111-2222-3333-4444-555555555555'
  const proj = path.join(dir, 'proj')
  fs.mkdirSync(path.join(proj, sid, 'subagents'), { recursive: true })
  fs.mkdirSync(path.join(proj, sid, 'tool-results'), { recursive: true })
  fs.writeFileSync(path.join(proj, `${sid}.jsonl`), '{}\n')
  fs.writeFileSync(path.join(proj, sid, 'subagents', 'agent-x.jsonl'), '{}\n')
  fs.writeFileSync(path.join(proj, sid, 'subagents', 'agent-x.meta.json'), '{}')
  fs.writeFileSync(path.join(proj, sid, 'tool-results', 'big.jsonl'), '{}\n')
  const has = (type: string): boolean => events.some((e) => e.type === type)
  await until(() => has('session') && has('subagent') && has('subagent-meta'))
  expect(events.find((e) => e.type === 'session')).toMatchObject({
    sessionId: sid,
    path: path.join(proj, `${sid}.jsonl`)
  })
  expect(events.find((e) => e.type === 'subagent')).toMatchObject({
    sessionId: sid,
    agentId: 'agent-x'
  })
  expect(events.find((e) => e.type === 'subagent-meta')).toMatchObject({
    sessionId: sid,
    agentId: 'agent-x'
  })
  expect(events.every((e) => !e.path.includes('tool-results'))).toBe(true)
})

it('watcher_reports_every_file_of_a_burst', async () => {
  const sub = path.join(dir, 'proj', '11111111-2222-3333-4444-555555555555', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  const old = path.join(sub, 'agent-old.jsonl')
  const before = path.join(sub, 'agent-before.jsonl')
  fs.writeFileSync(old, '{}\n')
  fs.utimesSync(old, 0, 0)
  fs.writeFileSync(before, '{}\n')
  const seen = new Set<string>()
  stop = watchRoots([dir], (e) => seen.add(e.path))
  // let the start-up scan finish, so that only the watcher can find the burst
  await until(() => seen.has(before))
  await new Promise((r) => setTimeout(r, 100))
  // written without yielding, so the changes pile up past the 4 KB Windows buffer
  const files = Array.from({ length: 40 }, (_, i) => path.join(sub, `agent-${i}.jsonl`))
  for (const f of files) fs.writeFileSync(f, '{}\n')
  await until(() => files.every((f) => seen.has(f)))
  expect(files.filter((f) => !seen.has(f))).toEqual([])
  expect(seen.has(before)).toBe(true)
  expect(seen.has(old)).toBe(false)
})

it('watcher_reports_nothing_after_stop', async () => {
  fs.mkdirSync(path.join(dir, 'proj'))
  fs.writeFileSync(path.join(dir, 'proj', 's.jsonl'), '{}\n')
  const events: WatchEvent[] = []
  watchRoots([dir], (e) => events.push(e))()
  await new Promise((r) => setTimeout(r, 200))
  expect(events).toEqual([])
})

// a new user has no .claude folder yet; a deleted root may also come back
it('watcher_attaches_to_a_root_made_later_and_remade', async () => {
  const root = path.join(dir, '.claude', 'projects')
  const proj = path.join(root, 'proj')
  const seen = new Set<string>()
  stop = watchRoots([root], (e) => seen.add(e.sessionId))
  const write = (id: string): void => fs.writeFileSync(path.join(proj, `${id}.jsonl`), '{}\n')
  for (const [first, live] of [['a', 'b'], ['c', 'd']]) {
    fs.mkdirSync(proj, { recursive: true })
    write(first)
    await until(() => seen.has(first))
    write(live) // after the scan, so the watcher itself must be on
    await until(() => seen.has(live))
    expect([...seen]).toEqual(expect.arrayContaining([first, live]))
    fs.rmSync(path.join(dir, '.claude'), { recursive: true, force: true })
  }
}, 30_000)

it('watcher_stop_ends_the_wait_for_a_missing_root', async () => {
  const root = path.join(dir, 'later')
  const events: WatchEvent[] = []
  vi.useFakeTimers()
  try {
    watchRoots([root], (e) => events.push(e))()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
