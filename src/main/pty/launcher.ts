import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { dirname, join, relative } from 'node:path'
import * as pty from '@lydell/node-pty'
import { classify } from '../agents/classify'
import type { Registry } from '../agents/registry'

const TASK_TOOLS = ['task_list', 'task_add', 'task_claim', 'task_update']

// `resume` goes on with the conversation of that id: Claude takes --session-id only for a new one
// `prompt` comes last, after "--": a text that begins with "-" is no option.
// The space: node-pty takes a text with a quote at both ends for quoted already, and it would arrive in pieces
export function buildLaunchArgs(sessionId: string, relayPath: string, name?: string, resume = false, prompt?: string, everyone = false): string[] {
  const hook = [{ hooks: [{ type: 'command', command: `node "${relayPath}"` }] }]
  const settings = JSON.stringify({
    hooks: { Notification: hook, Stop: hook, UserPromptSubmit: hook, SessionStart: hook }
  })
  // the tools of the Everyone room and the shared tasks, for this start only. Both flags take several values, so another flag must follow
  const server = join(dirname(relayPath), 'room', 'kitchen-room', 'server.mjs')
  const room = ['--mcp-config', JSON.stringify({ mcpServers: { 'kitchen-room': { command: 'node', args: [server] } } }), '--allowedTools', (everyone ? ['room_post', 'room_read', ...TASK_TOOLS] : TASK_TOOLS).map((t) => 'mcp__kitchen-room__' + t).join()]
  return [resume ? '--resume' : '--session-id', sessionId, ...room, '--settings', settings, ...(name ? ['--name', name] : []), ...(prompt ? ['--', prompt + ' '] : [])]
}

/** A resumed pane Claude has not spoken from yet: what it printed, and how to watch the session again. */
export type Starting = { out: string; undo: () => void }
// anything else after --resume would be read as a search word
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i

export interface LauncherOptions {
  registry: Registry
  port: number
  token: string
  relayPath: string
  command?: string // tests inject a harmless program; never real claude
  baseArgs?: string[]
  room?(): boolean // the Everyone room is on: its two tools need no question
  homeFolder?(): string // agents of the home folder work here instead: Claude never remembers trust for the home folder itself
}

export class Launcher extends EventEmitter {
  private ptys = new Map<string, pty.IPty>()
  private starting = new Map<string, Starting>()
  started = false // any pane this run, ended ones too
  constructor(private o: LauncherOptions) {
    super()
  }

  launch(opts: { cwd: string; tab?: string; name?: string; prompt?: string }): { sessionId: string } {
    const sessionId = randomUUID()
    const tab = opts.tab ?? classify({ cwd: opts.cwd }, { launched: true })
    this.spawn(sessionId, opts.cwd, buildLaunchArgs(sessionId, this.o.relayPath, opts.name, false, opts.prompt, this.o.room?.()))
    this.o.registry.markLaunched(sessionId, tab)
    return { sessionId }
  }

  /** Continue a watched session here. Its id and folder come from the registry. A second call starts nothing: false. */
  resume(sessionId: string): boolean {
    if (this.ptys.has(sessionId)) return false
    const conversation = this.o.registry.conversation(sessionId) // another one after a /clear in an earlier pane
    if (!UUID.test(conversation)) throw new Error('This session cannot be continued here.')
    const cwd = this.o.registry.resumable(sessionId)
    if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Its folder no longer exists: ${cwd}`)
    this.spawn(sessionId, cwd, buildLaunchArgs(conversation, this.o.relayPath, undefined, true, undefined, this.o.room?.()))
    this.starting.set(sessionId, { out: '', undo: this.o.registry.markResumed(sessionId) })
    return true
  }

  /** A hook came from this pane. True once, for a resumed one: Claude is up. */
  heard(sessionId: string): boolean {
    return this.starting.delete(sessionId)
  }

  private spawn(sessionId: string, cwd: string, args: string[]): void {
    const instead = this.o.homeFolder?.()
    if (instead && !relative(os.homedir(), cwd) && fs.statSync(instead, { throwIfNoEntry: false })?.isDirectory()) cwd = instead
    const p = pty.spawn(this.o.command ?? 'claude.exe', [...(this.o.baseArgs ?? []), ...args], {
      name: 'xterm-256color',
      cols: 120,
      rows: 30,
      cwd,
      env: {
        ...process.env,
        KITCHEN_PORT: String(this.o.port),
        KITCHEN_TOKEN: this.o.token,
        KITCHEN_SESSION: sessionId
      } as Record<string, string>
    })
    this.ptys.set(sessionId, p)
    this.started = true
    p.onData((d) => {
      const s = this.starting.get(sessionId)
      if (s) s.out = (s.out + d).slice(-2000)
      this.emit('data', sessionId, d)
    })
    p.onExit(({ exitCode }) => {
      const s = this.starting.get(sessionId) // still there: it ended before Claude was up
      this.starting.delete(sessionId)
      this.ptys.delete(sessionId)
      this.emit('exit', sessionId, exitCode, s)
    })
  }

  write(sessionId: string, data: string): boolean {
    const p = this.ptys.get(sessionId)
    if (!p) return false
    p.write(data)
    return true
  }
  cols(sessionId: string): number {
    return this.ptys.get(sessionId)?.cols ?? 0
  }
  stop(sessionId: string): void {
    this.ptys.get(sessionId)?.kill()
  }
  owns(sessionId: string): boolean {
    return this.ptys.has(sessionId)
  }
  get running(): number {
    return this.ptys.size
  }
  stopAll(): void {
    for (const p of [...this.ptys.values()]) p.kill()
  }
  resize(sessionId: string, cols: number, rows: number): void {
    try { this.ptys.get(sessionId)?.resize(cols, rows) } catch { /* node-pty throws in the second between a program's end and its exit event */ }
  }
}
