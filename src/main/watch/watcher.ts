import fs from 'node:fs'
import path from 'node:path'
import { STALE_MS } from '../agents/registry'

export type WatchEvent = {
  type: 'session' | 'subagent' | 'subagent-meta'
  path: string
  sessionId: string
  // Full file stem, e.g. "agent-ab12" (same for the .jsonl and its .meta.json).
  agentId?: string
}

const IGNORED = new Set(['tool-results', 'model-calls'])

// rel is "<project>/<session>.jsonl" or "<project>/<session>/subagents/agent-<id>(.jsonl|.meta.json)"
export function classify(root: string, rel: string): WatchEvent | null {
  const parts = rel.split(/[\\/]/)
  if (parts.some((p) => IGNORED.has(p))) return null
  const full = path.join(root, rel)
  if (parts.length === 2 && parts[1].endsWith('.jsonl')) {
    return { type: 'session', path: full, sessionId: parts[1].slice(0, -6) }
  }
  if (parts.length === 4 && parts[2] === 'subagents' && parts[3].startsWith('agent-')) {
    const f = parts[3]
    if (f.endsWith('.meta.json')) {
      return { type: 'subagent-meta', path: full, sessionId: parts[1], agentId: f.slice(0, -10) }
    }
    if (f.endsWith('.jsonl')) {
      return { type: 'subagent', path: full, sessionId: parts[1], agentId: f.slice(0, -6) }
    }
  }
  return null
}

// Sessions before helpers: a helper takes its tab from its lead. A folder glob cannot list is skipped, not fatal.
const PATTERNS = ['*/*.jsonl', '*/*/subagents/agent-*']

// Reports every recently written file under root. A call during a scan makes it run once more.
function scanner(root: string, on: (e: WatchEvent) => void, stopped: () => boolean): () => Promise<void> {
  let busy = false
  let again = false
  return async () => {
    again = true
    if (busy) return
    busy = true
    while (again && !stopped()) {
      again = false
      try {
        for (const pattern of PATTERNS) {
          for await (const rel of fs.promises.glob(pattern, { cwd: root })) {
            if (stopped()) return
            const e = classify(root, rel)
            if (!e) continue
            try {
              if (Date.now() - (await fs.promises.stat(e.path)).mtimeMs < STALE_MS && !stopped()) on(e)
            } catch {
              // vanished
            }
          }
        }
      } catch {
        // missing root
      }
    }
    busy = false
  }
}

const RETRY_MS = 2000

// A root can appear after the app starts (a new user has no .claude yet), or be deleted and made again:
// fs.watch cannot wait for that, so look now and then. Returns the stop function.
function watchRoot(root: string, on: (e: WatchEvent) => void): () => void {
  let stopped = false
  let w: fs.FSWatcher | undefined
  let ino: bigint | undefined // of the watched folder: a remade one has another
  const scan = scanner(root, on, () => stopped)
  const drop = (): void => {
    w?.close()
    w = undefined
  }
  const attach = (): void => {
    let now: bigint | undefined
    try {
      now = fs.statSync(root, { bigint: true }).ino
    } catch {
      // not there (yet, or any more)
    }
    if (w && now === ino) return
    drop()
    if (now === undefined) return
    try {
      w = fs.watch(root, { recursive: true }, (_ev, name) => {
        if (!name) return void scan() // Windows dropped a full buffer of changes: look for ourselves
        const e = classify(root, name.toString())
        if (e) on(e)
      })
    } catch {
      return // unreadable: try again later
    }
    w.on('error', drop)
    ino = now
    void scan() // pick up sessions already running before the watcher was on
  }
  attach()
  if (!w) void scan() // a folder that cannot be watched is still read once
  const timer = setInterval(attach, RETRY_MS)
  return () => {
    stopped = true
    clearInterval(timer)
    drop()
  }
}

export function watchRoots(roots: string[], on: (e: WatchEvent) => void): () => void {
  const stops = roots.map((root) => watchRoot(root, on))
  return () => stops.forEach((stop) => stop())
}
