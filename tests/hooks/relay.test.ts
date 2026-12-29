import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const relay = resolve('resources/hook-relay.mjs')

function env(extra: Record<string, string> = {}) {
  const e = { ...process.env } as Record<string, string>
  for (const k of Object.keys(e)) if (/^(KITCHEN|FISHBOWL)_/.test(k)) delete e[k]
  const appData = mkdtempSync(join(tmpdir(), 'relay-'))
  return { appData, env: { ...e, APPDATA: appData, ...extra } }
}

function run(args: string[], e: Record<string, string>) {
  const t = Date.now()
  const r = spawnSync(process.execPath, [relay, ...args], { input: '{}', env: e, encoding: 'utf8' })
  return { r, ms: Date.now() - t }
}

describe('hook-relay', () => {
  it('no endpoint file: exits 0, silent, under 3 s', () => {
    const { env: e } = env()
    const { r, ms } = run(['--global'], e)
    expect([r.status, r.stdout, r.stderr]).toEqual([0, '', ''])
    expect(ms).toBeLessThan(3000)
  })

  it('stale endpoint (closed port): exits 0, silent, under 3 s', async () => {
    const s = createServer()
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
    const port = (s.address() as { port: number }).port
    await new Promise((ok) => s.close(ok))
    const { appData, env: e } = env()
    for (const d of ['Kitchen', 'Fishbowl']) {
      mkdirSync(join(appData, d), { recursive: true })
      writeFileSync(join(appData, d, 'endpoint.json'), JSON.stringify({ port, token: 'x' }))
    }
    const { r, ms } = run(['--global'], e)
    expect([r.status, r.stdout, r.stderr]).toEqual([0, '', ''])
    expect(ms).toBeLessThan(3000)
  })

  it('--global inside a launched session posts nothing', async () => {
    let hits = 0
    const s = createServer((_q, res) => (hits++, res.end()))
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
    const port = String((s.address() as { port: number }).port)
    for (const name of ['KITCHEN_SESSION', 'FISHBOWL_SESSION']) {
      const { env: e } = env({ [name]: 'abc', KITCHEN_PORT: port, KITCHEN_TOKEN: 't' })
      // spawnSync would block the server's event loop, so run it off-thread
      const { spawn } = await import('node:child_process')
      const code = await new Promise((ok) => {
        const p = spawn(process.execPath, [relay, '--global'], { env: e })
        p.on('close', ok)
        p.stdin.end('{}')
      })
      expect(code).toBe(0)
    }
    await new Promise((ok) => s.close(ok))
    expect(hits).toBe(0)
  })
})
