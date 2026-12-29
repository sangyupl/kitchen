import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { dataDir } from '../../shared/data-dir.mjs'
import type { MemoryKind, MemoryRow } from '../../shared/types'

export const MEMORY_FILE: string =
  process.env.KITCHEN_MEMORY_DB || join(dataDir(process.env.APPDATA || homedir()), 'memory.db')

export interface MemoryStore {
  write(m: { namespace: string; kind: MemoryKind; text: string }): MemoryRow
  search(q: { query: string; namespace?: string; limit?: number }): MemoryRow[]
  forget(id: number): boolean
  close(): void
}

const KINDS = ['decision', 'convention', 'learning']
const NS = /^[a-z0-9._ -]{1,64}$/
const esc = (w: string): string => '%' + w.replace(/[\\%_]/g, '\\$&') + '%'

export function openMemory(file: string): MemoryStore {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout=3000')
  db.exec('PRAGMA journal_mode=WAL')
  db.exec(
    'CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY, ts INTEGER, namespace TEXT, kind TEXT, text TEXT)'
  )
  return {
    write(m) {
      const namespace = String(m.namespace ?? '').toLowerCase()
      const text = typeof m.text === 'string' ? m.text.trim() : ''
      if (!KINDS.includes(m.kind)) throw new Error('kind must be decision, convention or learning')
      if (!text || text.length > 2000) throw new Error('text must be 1 to 2000 characters')
      if (!NS.test(namespace)) throw new Error('namespace must be 1 to 64 characters: a-z, 0-9, . _ - and space')
      const ts = Date.now()
      const r = db
        .prepare('INSERT INTO memories(ts, namespace, kind, text) VALUES(?,?,?,?)')
        .run(ts, namespace, m.kind, text)
      return { id: Number(r.lastInsertRowid), ts, namespace, kind: m.kind, text }
    },
    search(q) {
      const words = String(q.query ?? '').split(/\s+/).filter(Boolean)
      const where = words.map(() => "text LIKE ? ESCAPE '\\'")
      const args: (string | number)[] = words.map(esc)
      if (q.namespace) {
        where.push("namespace IN (?, 'global')")
        args.push(q.namespace.toLowerCase())
      }
      const limit = Math.min(Math.max(Math.floor(q.limit ?? 20), 1), 100)
      const sql = `SELECT id, ts, namespace, kind, text FROM memories${
        where.length ? ' WHERE ' + where.join(' AND ') : ''
      } ORDER BY id DESC LIMIT ?`
      return db.prepare(sql).all(...args, limit) as unknown as MemoryRow[]
    },
    forget(id) {
      return Number(db.prepare('DELETE FROM memories WHERE id = ?').run(id).changes) > 0
    },
    close() {
      db.close()
    }
  }
}
