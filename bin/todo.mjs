// Usage: node bin/todo.mjs "<text>" -- appends one owner to-do record.
import { appendFileSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { dataDir } from '../src/shared/data-dir.mjs'

const text = process.argv.slice(2).join(' ').trim()
if (!text) {
  console.error('usage: node todo.mjs "<text>"')
  process.exit(1)
}
// One tick types this into a chef's terminal as the owner's word, so all of it must be seeable.
// Same rule in src/main/todos/store.ts.
const hidden = /[^\P{Cc}\t\n\r]|(?<!\p{Extended_Pictographic})\uFE0F|(?!\uFE0F)[\p{Cf}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}]/u
const why =
  text.length > 300
    ? `it has ${text.length} characters and the limit is 300 characters, so that the owner reads all of it`
    : hidden.test(text) && 'it has hidden characters (control, direction or zero-width ones, also the joiner inside some emoji) that the owner cannot see'
if (why) {
  console.error(`to-do not added: ${why}`)
  process.exit(1)
}
const file = process.env.KITCHEN_TODO_FILE || join(dataDir(process.env.APPDATA ?? ''), 'owner-todos.jsonl')
const record = { op: 'add', id: randomUUID(), text, created: Date.now() }
if (process.env.KITCHEN_SESSION) record.sessionId = process.env.KITCHEN_SESSION
mkdirSync(dirname(file), { recursive: true })
appendFileSync(file, JSON.stringify(record) + '\n')
console.log('to-do added')
