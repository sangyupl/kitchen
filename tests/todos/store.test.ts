import { describe, it, expect } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadTodos } from '../../src/main/todos/store'

const c301 = () => 'é'.repeat(301)
const add = (id: string, extra = {}) => JSON.stringify({ op: 'add', id, text: 'T ' + id, created: 1, ...extra })

function runCli(session: string) {
  const file = join(mkdtempSync(join(tmpdir(), 'aw-todo-')), 'sub', 'owner-todos.jsonl')
  const out = execFileSync('node', [resolve('bin/todo.mjs'), 'Sign the form'], {
    env: { ...process.env, KITCHEN_SESSION: session, KITCHEN_TODO_FILE: file },
    encoding: 'utf8'
  })
  return { out, lines: readFileSync(file, 'utf8').split('\n').filter(Boolean) }
}

describe('todo store', () => {
  it('fold_records', () => {
    const todos = loadTodos([
      add('a', { sessionId: 's1' }),
      JSON.stringify({ op: 'tick', id: 'a', note: 'done it', doneAt: 2, ts: 2 }),
      JSON.stringify({ op: 'delivery', id: 'a', result: 'delivered', ts: 3 })
    ])
    expect(todos).toEqual([
      { id: 'a', text: 'T a', sessionId: 's1', created: 1, source: 'claude', done: true, note: 'done it', doneAt: 2, delivery: 'delivered' }
    ])
  })

  it('todo_cli_appends', () => {
    const { out, lines } = runCli('s1')
    expect(out.trim()).toBe('to-do added')
    expect(lines).toHaveLength(1)
    const r = JSON.parse(lines[0])
    expect(r).toMatchObject({ op: 'add', text: 'Sign the form', sessionId: 's1' })
    expect(typeof r.id).toBe('string')
    expect(typeof r.created).toBe('number')
  })

  it('empty session stores no sessionId', () => {
    const { lines } = runCli('')
    expect('sessionId' in JSON.parse(lines[0])).toBe(false)
    expect('sessionId' in loadTodos(lines)[0]).toBe(false)
  })

  const HIDDEN = [0x1b, 0x07, 0x85, 0x202e, 0x2066, 0x200b, 0x200d, 0xad, 0xfeff, 0xe0041, 0xe0100, 0x3164, 0xfe0f, 0xe000, 0xd800].map((c) => String.fromCodePoint(c))
  const FINE = ['Line one\nline\ttwo\r\n', 'Check ⚠️ café 👍 日本', 'x'.repeat(300)]

  it('todo_cli_refuses_long_or_hidden_text', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'aw-todo-')), 'owner-todos.jsonl')
    const run = (text: string) => spawnSync('node', [resolve('bin/todo.mjs'), text], { env: { ...process.env, KITCHEN_TODO_FILE: file }, encoding: 'utf8' })
    for (const bad of ['x'.repeat(301), ...HIDDEN.filter((c) => c !== '\ud800').map((c) => `Sign ${c} it`)]) {
      const r = run(bad)
      expect(r.status, JSON.stringify(bad)).toBe(1)
      expect(r.stderr).toMatch(/not added: .*(300 characters|hidden)/)
    }
    expect(existsSync(file)).toBe(false)
    for (const ok of FINE) expect(run(ok).status, ok).toBe(0)
  })

  it('a long or hidden to-do from the file is listed, cut to what can be seen', () => {
    const texts = ['a'.repeat(5000), ...HIDDEN.map((c) => `Sign ${c} it`), c301(), '\u200b'.repeat(5000) + 'end']
    const out = loadTodos(texts.map((text, i) => add(String(i), { text })))
    expect(out).toHaveLength(texts.length)
    for (const t of out) {
      expect(t.text).toMatch(/^\[Cut: too long or hidden characters\] /)
      expect(t.text.length).toBeLessThanOrEqual(300)
      for (const c of HIDDEN) expect(t.text).not.toContain(c)
    }
    expect(out.at(-1)!.text).toMatch(/ end$/)
    expect(loadTodos(FINE.map((text, i) => add(String(i), { text }))).map((t) => t.text)).toEqual(FINE)
  })

  it('an approval keeps its whole step, which the card shows before Approve; hidden characters still go', () => {
    const [long, hidden] = loadTodos([add('a', { text: 'y'.repeat(400), approval: true }), add('b', { text: 'Ship\u202e it', approval: true })])
    expect(long.text).toBe('y'.repeat(400))
    expect(hidden.text).toBe('[Cut: too long or hidden characters] Ship it')
  })

  it('skips malformed lines', () => {
    expect(loadTodos(['{nope', '', add('a')]).map((t) => t.id)).toEqual(['a'])
  })

  it('ignores ticks and deliveries for unknown ids', () => {
    const todos = loadTodos([
      JSON.stringify({ op: 'tick', id: 'zz', ts: 1 }),
      JSON.stringify({ op: 'delivery', id: 'zz', result: 'delivered', ts: 1 }),
      add('a')
    ])
    expect(todos).toHaveLength(1)
    expect(todos[0].done).toBeUndefined()
  })
  it('rejects_forged_and_duplicate_adds', () => {
    const out = loadTodos([
      add('x'),
      JSON.stringify({ op: 'add', id: 'bad', text: { a: 1 }, created: 1 }),
      JSON.stringify({ op: 'tick', id: 'x', ts: 5 }),
      add('x', { text: 'again' })
    ])
    expect(out.map((t) => t.id)).toEqual(['x'])
    expect(out[0]).toMatchObject({ done: true, doneAt: 5, text: 'T x' })
  })

  it('an add record with approval:true loads as source approval', () => {
    expect(loadTodos([add('x', { approval: true }), add('y')]).map((t) => t.source)).toEqual(['approval', 'claude'])
  })
})
