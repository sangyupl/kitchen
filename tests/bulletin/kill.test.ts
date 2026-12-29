import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'

type Child = EventEmitter & { kill: ReturnType<typeof vi.fn>; stdout: EventEmitter; stderr: EventEmitter }
const spawned: Child[] = []
vi.mock('node:child_process', () => ({
  spawn: () => {
    const c = Object.assign(new EventEmitter(), { kill: vi.fn(() => void setImmediate(() => c.emit('close', null))), stdin: Object.assign(new EventEmitter(), { end: () => {} }), stdout: new EventEmitter(), stderr: new EventEmitter() })
    spawned.push(c)
    return c
  }
}))

const { runClaude, killCalls, removeCallDir } = await import('../../src/main/summary')

describe('stopping calls', () => {
  it('minimizing stops the summary calls only; quitting stops all', async () => {
    const summary = runClaude('a', [], 60_000, 'summary')
    const check = runClaude('b', [], 60_000, 'cook')
    killCalls('summary')
    await expect(summary).rejects.toThrow()
    expect(spawned[1].kill).not.toHaveBeenCalled()
    killCalls()
    await expect(check).rejects.toThrow()
    removeCallDir()
  })
})

describe('why a call failed', () => {
  const after = async (what: (c: Child) => void, ms = 60_000): Promise<string> => {
    const call = runClaude('the whole prompt', [], ms, 'cook').catch((e: Error) => e.message)
    what(spawned.at(-1)!)
    return await call
  }

  it('is said in a few plain words', async () => {
    expect(await after(() => {}, 10)).toBe('timed out after 10 ms')
    expect(await after((c) => c.emit('error', Object.assign(new Error('spawn claude.exe ENOENT'), { code: 'ENOENT' })))).toBe('claude not found')
    expect(await after((c) => (c.stderr.emit('data', Buffer.from('first\nbad option\n\n')), c.emit('close', 1)))).toBe('claude ended with code 1: bad option')
    // with --output-format json the CLI puts its own error on stdout
    expect(await after((c) => (c.stdout.emit('data', Buffer.from(JSON.stringify({ type: 'result', is_error: true, result: 'Usage limit reached' }))), c.emit('close', 1)))).toBe('claude ended with code 1: Usage limit reached')
    expect(await after((c) => (c.stderr.emit('data', Buffer.from('bad key sk-ant-api03-' + 'a'.repeat(40))), c.emit('close', 1)))).not.toContain('aaaa')
    expect((await after((c) => (c.stderr.emit('data', Buffer.from('y'.repeat(9000))), c.emit('close', 1)))).length).toBeLessThan(350)
    removeCallDir()
  })
})
