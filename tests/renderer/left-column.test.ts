/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/no-empty-function -- a stand-in DOM */
import { describe, it, expect, vi } from 'vitest'
import type { Todo } from '../../src/shared/types'

// just enough of a DOM for left-column.ts to draw the to-do list
class El {
  children: El[] = []
  parent: El | null = null
  className = ''
  textContent = ''
  value = ''
  type = ''
  hidden = false
  disabled = false
  checked = false
  scrollHeight = 0
  clientHeight = 0
  onclick?: (e: unknown) => void
  onchange?: () => void
  dataset: Record<string, string> = {}
  style = {}
  attrs: Record<string, string> = {}
  classList = { toggle: () => {}, add: () => {} }
  get isConnected() { return true }
  append(...els: El[]) { for (const e of els) this.insertBefore(e, null) }
  prepend() {}
  insertBefore(e: El, at: El | null) {
    e.remove()
    e.parent = this
    this.children.splice(at ? this.children.indexOf(at) : this.children.length, 0, e)
  }
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  getAttribute(k: string) { return this.attrs[k] }
  removeAttribute() {}
  addEventListener() {}
  focus() {}
  contains() { return false }
  querySelectorAll() { return [] }
}

const ids = new Map<string, El>()
const byId = (id: string): El => ids.get(id) ?? (ids.set(id, new El()), ids.get(id)!)
const tick = vi.fn()
vi.stubGlobal('document', { getElementById: byId, createElement: () => new El(), createElementNS: () => new El(), body: new El(), activeElement: null })
vi.stubGlobal('window', { wall: { tick } })

const { showTodos } = await import('../../src/renderer/left-column')

/** The row of one to-do whose text takes `full` px in a `shown` px box. */
function row(id: string, full: number, shown: number) {
  showTodos([{ id, text: 'Sign the form', created: 1, source: 'claude' } as Todo])
  const [hit, tx] = byId('todo-list').children[0].children
  const [box] = hit.children
  Object.assign(tx.children[0], { scrollHeight: full, clientHeight: shown })
  const press = () => ((box.checked = true), box.onchange!())
  return { hit, box, tx, press }
}

describe('ticking a to-do', () => {
  it('a cut-off one is opened by the first press and ticked by the next', () => {
    tick.mockClear()
    const r = row('long', 100, 40)
    r.press()
    expect(tick).not.toHaveBeenCalled()
    expect(r.box.checked).toBe(false)
    expect(r.box.disabled).toBe(false)
    expect(r.tx.attrs['aria-expanded']).toBe('true')
    expect(byId('need-say').textContent).toBe('Opened. Read it, then tick again.')
    r.press() // the open one is not cut off by its class; the fake sizes stay, so this is the state that decides
    expect(tick).toHaveBeenCalledWith('long', undefined)
  })

  it('one that shows whole ticks at once', () => {
    tick.mockClear()
    row('short', 40, 40).press()
    expect(tick).toHaveBeenCalledWith('short', undefined)
  })

  it('the second half of a double-click does not tick', () => {
    const { hit } = row('twice', 100, 40)
    const e = { detail: 2, preventDefault: vi.fn() }
    hit.onclick!(e)
    expect(e.preventDefault).toHaveBeenCalled()
  })
})
