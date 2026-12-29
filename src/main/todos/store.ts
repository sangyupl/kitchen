import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dataDir } from '../../shared/data-dir.mjs'
import type { Todo } from '../../shared/types'

export const TODO_FILE =
  process.env.KITCHEN_TODO_FILE || join(dataDir(process.env.APPDATA ?? ''), 'owner-todos.jsonl')

export type TodoRecord =
  | { op: 'add'; id: string; text: string; sessionId?: string; created: number; approval?: true; conversation?: string }
  | { op: 'tick'; id: string; note?: string; ts: number }
  | { op: 'delivery'; id: string; result: 'delivered' | 'not-delivered'; ts: number }

// One tick types a to-do into a chef's terminal as the owner's word. Same rule as bin/todo.mjs, which the file can be written without.
const HIDDEN = /[^\P{Cc}\t\n\r]|(?<!\p{Extended_Pictographic})\uFE0F|(?!\uFE0F)[\p{Cf}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu
const CUT = '[Cut: too long or hidden characters] '

/** A bad one stays listed, as only what can be seen of it. An approval's card shows its whole step, and the step must still match. */
function seeable(text: string, approval: boolean): string {
  const max = approval ? Infinity : 300
  const shown = text.replace(HIDDEN, '')
  if (shown === text && text.length <= max) return text
  return CUT + shown.slice(0, max - CUT.length).replace(HIDDEN, '') // the cut can leave half a character
}

/** Append-only so several writers (Claude sessions, the app) never clobber each other. */
export function appendRecord(record: TodoRecord, file: string = TODO_FILE): void {
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, JSON.stringify(record) + '\n')
}

/** Fold file lines by id in file order; bad lines and records for unknown ids are skipped. */
export function loadTodos(lines: string[]): Todo[] {
  const byId = new Map<string, Todo>()
  for (const line of lines) {
    let r: TodoRecord
    try {
      r = JSON.parse(line)
    } catch {
      continue
    }
    if (!r || typeof r !== 'object' || typeof r.id !== 'string') continue
    if (r.op === 'add') {
      if (typeof r.text !== 'string' || typeof r.created !== 'number' || byId.has(r.id)) continue
      if (r.sessionId !== undefined && typeof r.sessionId !== 'string') continue
      const t: Todo = { id: r.id, text: seeable(r.text, r.approval === true), created: r.created, source: r.approval === true ? 'approval' : 'claude' }
      if (r.sessionId) t.sessionId = r.sessionId
      if (typeof r.conversation === 'string') t.conversation = r.conversation
      byId.set(r.id, t)
    } else if (r.op === 'tick') {
      const t = byId.get(r.id)
      if (t) {
        t.done = true
        t.doneAt = typeof r.ts === 'number' ? r.ts : 0
        if (typeof r.note === 'string' && r.note) t.note = r.note
      }
    } else if (r.op === 'delivery') {
      const t = byId.get(r.id)
      if (t && (r.result === 'delivered' || r.result === 'not-delivered')) t.delivery = r.result
    }
  }
  return [...byId.values()]
}
