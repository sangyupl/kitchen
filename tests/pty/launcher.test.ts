import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Launcher } from '../../src/main/pty/launcher'
import { Registry } from '../../src/main/agents/registry'

// Fake "claude": a node script that prints its env + args then exits.
const script =
  'console.log("OUT:"+JSON.stringify({p:process.env.KITCHEN_PORT,t:process.env.KITCHEN_TOKEN,s:process.env.KITCHEN_SESSION,a:process.argv.slice(1)}))'

function make(): { l: Launcher; reg: Registry } {
  const reg = new Registry()
  const l = new Launcher({
    registry: reg,
    port: 1234,
    token: 'tk',
    relayPath: 'C:\\r\\hook-relay.mjs',
    command: process.execPath,
    baseArgs: ['-e', script, '--']
  })
  return { l, reg }
}

describe('Launcher', () => {
  it('spawns with env + args, marks launched, emits data and exit', async () => {
    const { l, reg } = make()
    const launched: [string, string][] = []
    const orig = reg.markLaunched.bind(reg)
    reg.markLaunched = (id, tab) => (launched.push([id, tab]), orig(id, tab))
    let buf = ''
    l.on('data', (_id, c) => (buf += c))
    const { sessionId } = l.launch({ cwd: process.env.TEMP ?? 'C:\\', tab: 'proj', name: 'nm' })
    const code = await new Promise<number>((r) => l.on('exit', (_id, c) => r(c)))
    expect(code).toBe(0)
    expect(launched).toEqual([[sessionId, 'proj']])
    const m = /OUT:(\{.*\})/.exec(buf)
    expect(m).toBeTruthy()
    const o = JSON.parse(m![1])
    expect(o).toMatchObject({ p: '1234', t: 'tk', s: sessionId })
    expect(o.a.slice(0, 2)).toEqual(['--session-id', sessionId])
    expect(JSON.parse(o.a[o.a.indexOf('--settings') + 1]).hooks.Stop).toBeTruthy()
    expect(o.a.slice(-2)).toEqual(['--name', 'nm'])
  }, 15000)

  it('remembers that a pane was started, also after it ended', async () => {
    const { l } = make()
    expect(l.started).toBe(false)
    const ended = new Promise((r) => l.on('exit', r))
    l.launch({ cwd: process.env.TEMP ?? 'C:\\', tab: 't' })
    await ended
    expect([l.running, l.started]).toEqual([0, true])
  }, 15000)

  it('agents of the home folder work in the folder set for them, all others stay where they are', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'other-'))
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'work-'))
    const cwdOf = async (cwd: string, homeFolder: string): Promise<string> => {
      const l = new Launcher({ registry: new Registry(), port: 1, token: 't', relayPath: 'r', command: process.execPath, baseArgs: ['-e', 'console.log("<"+require("path").basename(process.cwd())+">")', '--'], homeFolder: () => homeFolder })
      let buf = ''
      l.on('data', (_id, c) => (buf += c))
      const ended = new Promise((r) => l.on('exit', r))
      l.launch({ cwd, tab: 't' })
      await ended
      return /<([^<>]+)>/.exec(buf)?.[1] ?? buf
    }
    const home = os.homedir()
    const got = await Promise.all([cwdOf(home, work), cwdOf(home.toUpperCase() + '\\', work), cwdOf(other, work), cwdOf(home, ''), cwdOf(home, path.join(work, 'gone'))])
    expect(got.map((g) => g.toLowerCase())).toEqual([work, work, other, home, home].map((d) => path.basename(d).toLowerCase()))
    for (const d of [other, work]) fs.rmSync(d, { recursive: true, force: true })
  }, 15000)

  it('computes tab with classify when omitted', () => {
    const { l, reg } = make()
    const tabs: string[] = []
    reg.markLaunched = (_id, tab) => void tabs.push(tab)
    l.launch({ cwd: 'C:\\Work\\MyProj' })
    l.stop([...(l as unknown as { ptys: Map<string, unknown> }).ptys.keys()][0])
    expect(tabs).toEqual(['myproj'])
  })

  it('write, resize, stop on a live pty', async () => {
    const reg = new Registry()
    const l = new Launcher({
      registry: reg,
      port: 1,
      token: 't',
      relayPath: 'r',
      command: process.execPath,
      baseArgs: ['-e', 'process.stdin.on("data",d=>console.log("GOT:"+JSON.stringify(String(d))));setInterval(()=>{},1000)', '--']
    })
    let buf = ''
    l.on('data', (_i, c) => (buf += c))
    const { sessionId } = l.launch({ cwd: process.env.TEMP ?? 'C:\\', tab: 't' })
    l.write(sessionId, 'hi\r')
    l.resize(sessionId, 100, 30)
    for (let i = 0; i < 200 && !buf.includes('GOT:"hi'); i++) await new Promise((r) => setTimeout(r, 50))
    expect(buf).toContain('GOT:"hi')
    expect(() => l.write('nope', 'x')).not.toThrow()
    const exited = new Promise((r) => l.on('exit', () => r(true)))
    l.stop(sessionId)
    expect(await exited).toBe(true)
  }, 15000)
})

describe('Continue here: a watched session goes on in a pane', () => {
  const ID = '11111111-2222-4333-8444-555555555555'
  const STAYS = 'console.log("ARGS:"+JSON.stringify(process.argv.slice(1)));setInterval(()=>{},1000)'
  /** A registry that has watched one session, started in `cwd`. */
  function watched(script = STAYS, cwd = os.tmpdir()) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-'))
    const file = path.join(dir, ID + '.jsonl')
    fs.writeFileSync(file, '{}')
    const reg = new Registry()
    reg.upsertFromWatch({ type: 'session', path: file, sessionId: ID }, [
      { kind: 'meta', cwd, entrypoint: 'cli', ts: 1 },
      { kind: 'text', role: 'user', text: 'Fix the login page', ts: 1 }
    ])
    const l = new Launcher({ registry: reg, port: 1, token: 't', relayPath: 'r', command: process.execPath, baseArgs: ['-e', script, '--'] })
    let out = ''
    l.on('data', (_i, c) => (out += c))
    const end = (): Promise<[number, { out: string; undo(): void } | undefined]> =>
      new Promise((r) => l.on('exit', (_i, c, s) => (fs.rmSync(dir, { recursive: true, force: true }), r([c, s]))))
    return { reg, l, end, out: () => out }
  }

  it('asks Claude to resume, keeps the same agent, and a second press starts nothing', async () => {
    const { reg, l, end, out } = watched()
    const before = { ...reg.get(ID)! }
    const ended = end()
    l.resume(ID)
    l.resume(ID)
    expect(l.running).toBe(1)
    expect(reg.all()).toHaveLength(1)
    expect(reg.get(ID)).toMatchObject({ kind: 'launched', steerable: true, title: before.title, tab: before.tab, startedAt: before.startedAt })
    for (let i = 0; i < 200 && !out().includes('"--settings"'); i++) await new Promise((r) => setTimeout(r, 50))
    expect(out()).toContain(`ARGS:["--resume","${ID}","--mcp-config"`)
    expect(out()).not.toContain('--session-id')
    expect(l.heard(ID)).toBe(true)
    expect(l.heard(ID)).toBe(false)
    l.stop(ID)
    await ended
  }, 15000)

  it('after /clear in the pane, Continue here resumes the new conversation, the one the log shows', async () => {
    const NEW = '33333333-2222-4333-8444-555555555555'
    const { reg, l, end, out } = watched()
    const file = path.join(os.tmpdir(), NEW + '.jsonl')
    fs.writeFileSync(file, '{}')
    let ended = end()
    l.resume(ID)
    reg.adopt(NEW, ID) // the pane's hook after /clear
    reg.upsertFromWatch({ type: 'session', path: file, sessionId: NEW }, [{ kind: 'text', role: 'user', text: 'Now the price list', ts: Date.now() }])
    l.heard(ID)
    l.stop(ID)
    await ended
    reg.markExited(ID)
    expect(reg.get(ID)).toMatchObject({ kind: 'outside', conversation: NEW, title: 'Now the price list', filePath: file })
    reg.upsertFromWatch({ type: 'session', path: file, sessionId: NEW }, [{ kind: 'text', role: 'assistant', text: 'elsewhere', ts: Date.now() + 1000 }])
    expect(reg.get(ID)!.status).toBe('running')
    ended = end()
    l.resume(ID) // a try that fails: ended before Claude was up
    l.stop(ID)
    ;(await ended)[1]!.undo()
    ended = end()
    l.resume(ID)
    for (let i = 0; i < 200 && !out().includes(`"--resume","${NEW}"`); i++) await new Promise((r) => setTimeout(r, 50))
    expect(out()).toContain(`"--resume","${NEW}"`)
    l.stop(ID)
    await ended
    fs.rmSync(file, { force: true })
  }, 15000)

  it('takes an ended session too', async () => {
    const { reg, l, end } = watched()
    reg.setStatus(ID, 'done')
    const ended = end()
    l.resume(ID)
    expect(reg.get(ID)).toMatchObject({ kind: 'launched', status: 'running' })
    l.stop(ID)
    await ended
  }, 15000)

  it('a folder that no longer exists, a pane that holds it already, and an unknown id are refused', () => {
    const gone = watched(STAYS, path.join(os.tmpdir(), 'no-such-folder-9f2'))
    expect(() => gone.l.resume(ID)).toThrow('Its folder no longer exists')
    expect(gone.reg.get(ID)!.kind).toBe('outside')
    const held = watched()
    held.reg.markLaunched('pane', 't')
    held.reg.adopt(ID, 'pane')
    expect(() => held.l.resume(ID)).toThrow('already runs in Kitchen')
    expect(() => held.l.resume('22222222-2222-4333-8444-555555555555')).toThrow()
    expect(gone.l.running + held.l.running).toBe(0)
  })

  it('Claude closing before it is up gives the reason, and the session is watched again', async () => {
    const { reg, l, end } = watched('console.log("No conversation found");setTimeout(()=>process.exit(1),300)')
    reg.setStatus(ID, 'idle')
    const ended = end()
    l.resume(ID)
    const [code, s] = await ended
    expect(code).toBe(1)
    expect(s!.out).toContain('No conversation found')
    s!.undo()
    expect(reg.get(ID)).toMatchObject({ kind: 'outside', steerable: false, status: 'idle' })
    expect(reg.holder(ID)!.kind).toBe('outside')
  }, 15000)
})
