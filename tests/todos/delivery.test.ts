import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Delivery } from '../../src/main/todos/delivery'
import { COOK_LINE, ROOM_LINE } from '../../src/shared/user-text'
import { parseLine } from '../../src/main/transcript/parse'
import type { Agent, Todo } from '../../src/shared/types'
import type { HookMsg } from '../../src/main/hooks/server'
import type { TodoRecord } from '../../src/main/todos/store'

const ag = (id: string, o: Partial<Agent> = {}): Agent => ({
  id, kind: 'launched', steerable: true, title: id, tab: 'T', status: 'running', filePath: '', lastActivity: 1, ...o
})

let failWrite = false
beforeEach(() => ((failWrite = false), vi.useFakeTimers()))
afterEach(() => vi.useRealTimers())

function setup(agents: Agent[], todos: Todo[]) {
  const map = new Map(agents.map((a) => [a.id, a]))
  const writes: [string, string][] = []
  const records: TodoRecord[] = []
  const held = new Map<string, string>()
  const gone = new Set<string>() // approvals whose step no longer stands
  const d = new Delivery({
    registry: { get: (id) => map.get(id), holder: (id) => map.get(held.get(id) ?? id), all: () => [...map.values()] },
    approvalStands: (t) => !gone.has(t.id),
    write: (id, t) => (failWrite ? false : (writes.push([id, t]), true)),
    owns: (id) => map.has(id),
    append: (r) => {
      records.push(r)
      if (r.op === 'tick') todos.find((t) => t.id === r.id)!.done = true
    },
    load: () => todos
  })
  const hook = (event: HookMsg['event'], sessionId: string, notificationType?: string): void => {
    const a = map.get(sessionId)
    if (a) a.status = event === 'Stop' ? 'idle' : event === 'Notification' ? (notificationType?.includes('permission') ? 'needs-you' : 'idle') : 'running'
    d.onHook({ event, sessionId, notificationType })
  }
  /** Its turn ends, and the second after it passes. */
  const stop = (sessionId: string): void => (hook('Stop', sessionId), vi.advanceTimersByTime(1000), d.resolve())
  /** A line of the transcript. */
  const line = (sessionId: string, text: string): void => d.read(sessionId, [{ kind: 'text', role: 'user', text, ts: Date.now(), origin: 'human' }])
  return { d, writes, records, hook, stop, line, map, held, gone }
}
const todo = (o: Partial<Todo> = {}): Todo => ({ id: 'a', text: 'Sign the form', created: 1, source: 'claude', sessionId: 's1', ...o })

describe('Delivery', () => {
  it('a line stamped right after Kitchen’s Enter counts, however late the Enter call returns', () => {
    const { d, stop, line } = setup([ag('s1')], [todo()])
    d.tick('a')
    stop('s1')
    // an overloaded computer: the terminal program stamps its line before the write call is back
    const deps = d['d']
    const real = deps.write
    let stamped = 0
    deps.write = (id, t) => {
      const ok = real(id, t)
      if (t === '\r') ((stamped = Date.now()), vi.setSystemTime(stamped + 40))
      return ok
    }
    vi.advanceTimersByTime(200)
    d.read('s1', [{ kind: 'text', role: 'user', text: 'Owner finished: Sign the form.', ts: stamped, origin: 'human' }])
    expect(d.draft('s1')).toBe(false)
  })

  it('keys typed and erased before Kitchen’s line is read leave no draft', () => {
    const { d, stop, line } = setup([ag('s1')], [todo()])
    d.tick('a')
    stop('s1')
    vi.advanceTimersByTime(200)
    d.keys('s1', 'ab')
    line('s1', 'Owner finished: Sign the form.')
    expect(d.draft('s1')).toBe(true) // theirs is still there
    d.keys('s1', '\x7f')
    d.keys('s1', '\x7f')
    expect(d.draft('s1')).toBe(false)
  })

  it('Ctrl+C right after Kitchen’s Enter can bring its text back: the box is not called empty', () => {
    const { d, stop, line } = setup([ag('s1')], [todo()])
    d.tick('a')
    stop('s1')
    vi.advanceTimersByTime(200)
    d.keys('s1', '\x03')
    line('s1', 'Owner finished: Sign the form.')
    expect(d.draft('s1')).toBe(true)
  })

  it('keys after Kitchen’s Enter keep waiting until the line with Kitchen’s own text is read', () => {
    const { d, stop, line } = setup([ag('s1')], [todo()])
    d.tick('a')
    stop('s1')
    vi.advanceTimersByTime(200)
    d.keys('s1', 'a')
    d.keys('s1', '\x7f')
    line('s1', 'something else')
    expect(d.draft('s1')).toBe(true)
    line('s1', 'Owner finished: Sign the form.')
    expect(d.draft('s1')).toBe(false)
  })
  it('types nothing into a continued session before its first prompt there: a "Resume this conversation?" may be open', () => {
    const { d, writes, hook, map, stop } = setup([ag('s1')], [todo()])
    d.hold('s1')
    map.get('s1')!.status = 'idle' // its start hook has fired
    d.tick('a')
    d.resolve()
    expect(writes).toEqual([])
    expect(d.isHeld('s1')).toBe(true)
    expect(d.todos()[0]).toMatchObject({ delivery: 'queued', held: true })
    hook('UserPromptSubmit', 's1')
    expect(d.isHeld('s1')).toBe(false)
    stop('s1')
    expect(writes).toEqual([['s1', 'Owner finished: Sign the form.']])
  })

  it('holds_until_idle', () => {
    const { d, writes, stop } = setup([ag('s1')], [todo()])
    d.tick('a', 'ok\r\nEXTRA')
    expect(writes).toEqual([])
    expect(d.todos().find((t) => t.id === 'a')!.delivery).toBe('queued')
    stop('s1')
    expect(writes).toEqual([['s1', 'Owner finished: Sign the form. Note: ok EXTRA']])
    vi.advanceTimersByTime(200)
    expect(writes[1]).toEqual(['s1', '\r'])
    d.tick('a')
    stop('s1')
    expect(writes.length).toBe(2)
  })

  it('an approval that no longer stands is not typed, nor entered; to-dos are not asked', () => {
    const a = setup([ag('s1')], [todo({ source: 'approval' })])
    a.d.tick('a')
    a.gone.add('a')
    a.stop('s1')
    expect(a.writes).toEqual([])
    expect(a.records.at(-1)).toMatchObject({ op: 'delivery', result: 'not-delivered' })

    const b = setup([ag('s1')], [todo({ source: 'approval' })])
    b.d.tick('a')
    b.stop('s1')
    b.gone.add('a') // between the text and its Enter
    vi.advanceTimersByTime(200)
    expect(b.writes.map(([, t]) => t[0])).toEqual(['O', '\x15'])
    expect(b.records.at(-1)).toMatchObject({ result: 'not-delivered' })
    b.stop('s1')
    expect(b.writes.length).toBe(2)

    const c = setup([ag('s1')], [todo()])
    c.gone.add('a')
    c.d.tick('a')
    c.stop('s1')
    expect(c.writes.length).toBe(1)
  })

  it('skips_Enter_if_a_prompt_appears_in_the_window', () => {
    const { d, writes, map, stop } = setup([ag('s1')], [todo()])
    d.tick('a')
    stop('s1')
    expect(writes.length).toBe(1)
    map.get('s1')!.status = 'needs-you'
    vi.advanceTimersByTime(200)
    expect(writes.filter((w) => w[1] === '\r')).toEqual([])
  })

  it('never_delivers_on_permission_prompt', () => {
    const { d, writes, hook, stop } = setup([ag('s1')], [todo()])
    d.tick('a')
    hook('Notification', 's1', 'permission_prompt')
    expect(writes).toEqual([])
    stop('s1')
    expect(writes).toEqual([['s1', 'Owner finished: Sign the form.']])
  })

  it('only the agent that asked gets it, never another chef of the project', () => {
    const { d, writes, records } = setup([ag('s1', { status: 'done' }), ag('s2', { status: 'idle' })], [todo()])
    d.tick('a')
    expect(writes).toEqual([])
    expect(records.at(-1)).toMatchObject({ op: 'delivery', result: 'not-delivered' })
  })

  it('no_session_not_delivered', () => {
    const { d, writes, records } = setup([ag('s2', { status: 'idle' })], [todo({ sessionId: undefined })])
    d.tick('a')
    expect(writes).toEqual([])
    expect(records.at(-1)).toMatchObject({ op: 'delivery', result: 'not-delivered' })
  })

  it('not_delivered_to_a_watched_session', () => {
    const { d, writes, records } = setup([ag('s1', { kind: 'outside', steerable: false, status: 'idle' })], [todo()])
    d.tick('a')
    expect(writes).toEqual([])
    expect(records.at(-1)).toMatchObject({ op: 'delivery', result: 'not-delivered' })
  })

  it('permission_todos_are_not_tickable', () => {
    const { d, writes, hook } = setup([ag('s1', { status: 'idle' })], [])
    hook('Notification', 's1', 'permission_prompt')
    const p = d.todos().find((t) => t.source === 'permission')!
    expect(p).toBeTruthy()
    d.tick(p.id)
    expect(writes).toEqual([])
    hook('UserPromptSubmit', 's1')
    expect(d.todos().find((t) => t.id === p.id)!.done).toBe(true)
  })

  it('an answered permission or an idle notice closes it', () => {
    const { d, hook } = setup([ag('s1')], [])
    const open = (): number => d.todos().filter((t) => t.source === 'permission' && !t.done).length
    hook('Notification', 's1', 'permission_prompt')
    d.answered('s1')
    expect(open()).toBe(0)
    hook('Notification', 's1', 'permission_prompt')
    hook('Notification', 's1', 'idle_prompt')
    expect(open()).toBe(0)
  })

  // a cook's permission prompt opens in the chef's terminal: Enter there would approve it
  const cook = (o: Partial<Agent> = {}): Agent => ag('s1/c', { kind: 'subagent', parentId: 's1', steerable: false, lastActivity: Date.now(), ...o })
  it('waits while a cook may be asking, and sends once it is done', () => {
    const { d, writes, map } = setup([ag('s1', { status: 'idle' }), cook()], [todo()])
    d.tick('a')
    expect(writes).toEqual([])
    expect(d.todos()[0].delivery).toBe('queued')
    map.get('s1/c')!.status = 'done'
    d.resolve()
    expect(writes).toHaveLength(1)
  })

  it('takes the text back instead of Enter if a cook woke up, and sends it later', () => {
    const { d, writes, map, records } = setup([ag('s1', { status: 'idle' })], [todo()])
    d.tick('a')
    expect(writes).toHaveLength(1)
    map.set('s1/c', cook())
    vi.advanceTimersByTime(200)
    // one write: a press sent on its own to an already empty box makes later typing vanish
    const taken = writes.filter((w) => w[1].includes('\x15'))
    expect(taken).toHaveLength(1)
    expect(taken[0][1]).toMatch(/^\x15{3,}$/) // one press clears one screen line
    expect(records.at(-1)).toMatchObject({ op: 'tick' })
    expect(d.todos()[0].delivery).toBe('queued')
    map.delete('s1/c')
    d.resolve()
    vi.advanceTimersByTime(200)
    expect(writes.filter((w) => !w[1].includes('\x15')).map((w) => w[1])).toEqual(['Owner finished: Sign the form.', 'Owner finished: Sign the form.', '\r'])
    expect(records.at(-1)).toMatchObject({ result: 'delivered' })
  })

  it('types nothing while a question is open', () => {
    const { d, writes, hook, map } = setup([ag('s1')], [todo()])
    hook('Notification', 's1', 'permission_prompt')
    map.get('s1')!.status = 'idle'
    d.tick('a')
    expect(writes).toEqual([])
    d.answered('s1')
    expect(writes).toHaveLength(1)
  })

  it('reaches the pane that resumed the asking conversation', () => {
    const { d, writes, held } = setup([ag('s1', { status: 'done' }), ag('s2', { status: 'idle' })], [todo()])
    held.set('s1', 's2')
    d.moved('s2', 's1')
    d.tick('a')
    expect(writes).toEqual([['s2', 'Owner finished: Sign the form.']])
  })

  it('write_failure_is_not_delivered', () => {
    const { d, records } = setup([ag('s1', { status: 'idle' })], [todo()])
    failWrite = true
    d.tick('a')
    expect(records.at(-1)).toMatchObject({ op: 'delivery', result: 'not-delivered' })
  })

  it('its own Enter is over once the line stands in the transcript; if Claude did not take it, the reason shows and nothing is typed twice', () => {
    const { d, writes, hook, line, stop } = setup([ag('s1', { status: 'idle' })], [todo(), todo({ id: 'b', text: 'B' }), todo({ id: 'c', text: 'C' })])
    const texts = (): string[] => writes.map(([, t]) => t).filter((t) => t.length > 1)
    d.tick('a')
    d.tick('b')
    vi.advanceTimersByTime(200)
    hook('Notification', 's1', 'idle_prompt')
    stop('s1')
    expect(texts()).toHaveLength(1)
    expect(d.todos()[1]).toMatchObject({ delivery: 'queued', draft: true })
    line('s1', texts()[0])
    d.resolve()
    expect(texts()).toHaveLength(2)
    d.tick('c')
    vi.advanceTimersByTime(4000)
    d.resolve()
    expect(texts()).toHaveLength(2)
    d.keys('s1', '\x03') // the way out the reason names
    d.resolve()
    expect(texts().at(-1)).toBe('Owner finished: C.')
  })

  it('after a wake from the Everyone room a to-do is still typed', () => {
    const { d, writes, line } = setup([ag('s1', { status: 'idle' })], [todo()])
    d.send('room:s1', { session: 's1', text: ROOM_LINE, done: () => {} })
    vi.advanceTimersByTime(200)
    d.tick('a')
    expect(writes).toEqual([['s1', ROOM_LINE], ['s1', '\r']])
    line('s1', ROOM_LINE)
    d.resolve()
    expect(writes[2]).toEqual(['s1', 'Owner finished: Sign the form.'])
  })

  it('the cook’s line ends its own Enter too', () => {
    const { d, writes, line } = setup([ag('s1', { status: 'idle' })], [todo()])
    d.send('cook:s1', { session: 's1', text: COOK_LINE + 'Missing: tests.', done: () => {} })
    vi.advanceTimersByTime(200)
    line('s1', COOK_LINE + 'Missing: tests.')
    d.tick('a')
    expect(writes).toHaveLength(3)
  })

  it('waits a second after a stop, and takes the text back if another stop comes before its Enter', () => {
    const { d, writes, hook } = setup([ag('s1')], [todo()])
    d.tick('a')
    hook('Stop', 's1')
    vi.advanceTimersByTime(900)
    d.resolve()
    expect(writes).toEqual([])
    vi.advanceTimersByTime(100)
    d.resolve()
    expect(writes).toHaveLength(1)
    hook('UserPromptSubmit', 's1')
    hook('Stop', 's1')
    vi.advanceTimersByTime(200)
    expect(writes[1][1]).toMatch(/^\x15+$/)
    vi.advanceTimersByTime(1000)
    d.resolve()
    vi.advanceTimersByTime(200)
    expect(writes.slice(2).map(([, t]) => t)).toEqual(['Owner finished: Sign the form.', '\r'])
  })

  it('a to-do from before a /clear is not typed into the new conversation, one of the conversation now there is', () => {
    const { d, writes, records, line } = setup([ag('s1', { status: 'idle' })], [todo({ created: Date.now() }), todo({ id: 'b', text: 'B', created: Date.now() + 2000 }), todo({ id: 'c', text: 'C', created: Date.now() })])
    d.moved('s1', 's1')
    vi.advanceTimersByTime(1000)
    d.moved('s1', 'new')
    d.tick('a')
    expect(writes).toEqual([])
    expect(records.at(-1)).toMatchObject({ id: 'a', result: 'not-delivered' })
    vi.advanceTimersByTime(2000)
    d.tick('b')
    expect(writes[0][1]).toBe('Owner finished: B.')
    vi.advanceTimersByTime(200)
    line('s1', 'Owner finished: B.')
    d.moved('s1', 's1') // resumed
    d.tick('c')
    expect(writes.at(-1)![1]).toBe('Owner finished: C.')
  })

  it('shutdown_and_exit_resolve_queued', () => {
    const { d, records, map } = setup([ag('s1')], [todo()])
    d.tick('a')
    map.get('s1')!.status = 'failed'
    d.resolve()
    expect(records.at(-1)).toMatchObject({ result: 'not-delivered' })
    const x = setup([ag('s1')], [todo()])
    x.d.tick('a')
    x.d.shutdown()
    expect(x.records.at(-1)).toMatchObject({ result: 'not-delivered' })
  })

  it('ticked_without_record_shows_not_delivered', () => {
    const { d } = setup([ag('s1')], [todo({ done: true })])
    expect(d.todos()[0].delivery).toBe('not-delivered')
  })

  it('an approval types Owner approved: <task>. into the idle launched lead', () => {
    const { d, writes } = setup([ag('s1', { status: 'idle' })], [todo({ text: 'Write tests', source: 'approval' })])
    d.tick('a')
    expect(writes[0][1]).toBe('Owner approved: Write tests.')
  })

  describe('the owner’s own typing', () => {
    const FULL = 'Owner finished: Sign the form.'
    const typed = (w: [string, string][]): string => w.map(([, t]) => t).join('|')
    const said = (text: string): Parameters<Delivery['read']>[1] => [{ kind: 'text', role: 'user', text, ts: Date.now(), origin: 'human' }]

    it('waits behind half-typed text, says so, and goes once that was sent', () => {
      const { d, writes, hook, stop } = setup([ag('s1', { status: 'idle' })], [todo()])
      d.keys('s1', 'h')
      d.keys('s1', 'i')
      d.tick('a')
      d.resolve()
      expect(typed(writes)).toBe('h|i')
      expect(d.todos()[0]).toMatchObject({ delivery: 'queued', draft: true })
      d.keys('s1', '\r')
      d.resolve() // not yet: it may only have picked a file name
      expect(typed(writes)).toBe('h|i|\r')
      d.read('s1', said('hi'))
      hook('UserPromptSubmit', 's1')
      expect(d.todos()[0].draft).toBeUndefined()
      stop('s1')
      expect(writes.at(-1)).toEqual(['s1', FULL])
    })

    it('waits while the menu of a slash command may be open, until the transcript says it is over', () => {
      const { d, writes } = setup([ag('s1', { status: 'idle' })], [todo()])
      for (const k of ['/model', '\r', '\x1b[B', '\x1b']) d.keys('s1', k)
      d.tick('a')
      expect(writes).toHaveLength(4)
      const line = { type: 'system', subtype: 'local_command', content: '<command-name>/model</command-name>', timestamp: new Date().toISOString() }
      d.read('s1', parseLine(JSON.stringify(line)))
      d.resolve()
      expect(writes.at(-1)).toEqual(['s1', FULL])
    })

    it('keeps what is typed between text and Enter back, then hands it on key by key', () => {
      const { d, writes } = setup([ag('s1', { status: 'idle' })], [todo(), todo({ id: 'b', text: 'B' })])
      d.tick('a')
      vi.advanceTimersByTime(100)
      d.keys('s1', 'n')
      d.keys('s1', 'o')
      expect(typed(writes)).toBe(FULL)
      vi.advanceTimersByTime(50)
      expect(typed(writes)).toBe(`${FULL}|\r`)
      vi.advanceTimersByTime(500)
      expect(typed(writes)).toBe(`${FULL}|\r|n|o`)
      d.tick('b')
      d.onHook({ event: 'SessionStart', sessionId: 's1' }) // the sent text is over, the owner's is still there
      d.resolve()
      expect(typed(writes)).toBe(`${FULL}|\r|n|o`)
    })

    it('a lone Left in the empty box of an idle chef is not passed on; anywhere else it is', () => {
      const { d, writes, map } = setup([ag('s1', { status: 'idle' })], [todo()])
      d.keys('s1', '\x1b[D')
      d.keys('s1', '\x1bOD')
      expect(writes).toEqual([])
      map.get('s1')!.status = 'needs-you' // between the tabs of a question
      d.keys('s1', '\x1b[D')
      map.set('s1/c', cook()) // a cook's question in the chef's terminal
      map.get('s1')!.status = 'idle'
      d.keys('s1', '\x1b[D')
      map.delete('s1/c')
      d.keys('s1', 'a')
      d.keys('s1', '\x1b[D')
      expect(typed(writes)).toBe('\x1b[D|\x1b[D|a|\x1b[D')
    })

    it('taking the text back never takes the owner’s', () => {
      const { d, writes, map } = setup([ag('s1', { status: 'idle' })], [todo()])
      d.tick('a')
      d.keys('s1', 'n')
      map.get('s1')!.status = 'needs-you'
      vi.advanceTimersByTime(500)
      expect(writes.map(([, t]) => t.replace(/\x15+/, 'UNDO'))).toEqual([FULL, 'UNDO', 'n'])
      map.get('s1')!.status = 'idle'
      d.resolve()
      expect(writes).toHaveLength(3)
    })

    it('a text that ends in a backslash is still sent: Claude reads one before Enter as a new line', () => {
      const { d, writes } = setup([ag('s1', { status: 'idle' })], [todo()])
      d.tick('a', 'it is in C:\\')
      expect(writes[0][1]).toMatch(/\\ $/)
    })
  })

  it('says what a text waits for, and ends one that would leave Claude’s list of files open', () => {
    const { d, writes, stop, map } = setup([ag('s1')], [])
    const a = map.get('s1')!
    expect(d.waits(a)).toBe('busy')
    d.onHook({ event: 'Notification', sessionId: 's1', notificationType: 'permission_prompt' })
    a.status = 'idle' // the page is behind: the question still counts
    expect(d.waits(a)).toBe('question')
    stop('s1')
    expect(d.waits(a)).toBeUndefined()
    d.keys('s1', 'x')
    expect(d.waits(a)).toBe('draft')
    d.keys('s1', '\x7f')
    d.send('k', { session: 's1', text: 'look at @src', done: () => {} })
    expect(writes.at(-1)![1]).toBe('look at @src ')
    expect(d.waits(a)).toBe('busy')
    d.hold('s1')
    expect(d.waits(a)).toBe('start')
  })
})
