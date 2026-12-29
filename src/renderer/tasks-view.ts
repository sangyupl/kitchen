// The shared tasks of one project folder, on the Board. Nothing here tells an agent anything.
import { getAgents, openAgent } from './panels'
import { button, el as make, place, setText, showReviews } from './left-column'
import { approveGuard } from './approve-guard'
import { lookOf } from './face'
import { picture } from './chat-parts'
import { inReview, lastSign, reviewLines } from './board-model'
import { TASK_MAX } from '../shared/user-text'
import type { SharedTask, TaskList, TaskLists, TaskPress } from '../shared/types'

const COLS = {
  todo: ['To do', 'Nothing waiting'],
  doing: ['Doing', 'Nothing in progress'],
  review: ['In review', 'Nothing to look at'],
  done: ['Done', 'Nothing finished yet']
} as const
const STATES = Object.keys(COLS) as SharedTask['state'][]
/** What a press does, and what is said once it has. */
const SAID: Record<TaskPress, string> = { edit: 'Saved.', delete: 'Deleted.', take: 'Back in To do.', done: 'Moved to Done.', back: 'Back in To do.' }

let state: TaskLists = { lists: [] }
let told: () => void = () => {}
const tab = document.querySelector<HTMLElement>('#toolbar [data-view="board"]')!
const count = make('span', 'b-count')
async function load(): Promise<void> {
  state = await window.wall.tasksView().catch(() => state)
  const n = inReview(state.lists)
  count.replaceChildren(String(n), make('span', 'sr', n === 1 ? ' shared task in review' : ' shared tasks in review'))
  if (!n) count.remove()
  else if (!count.isConnected) tab.append(count)
  showReviews(reviewLines(state.lists))
  told()
}
window.wall.onTasks(() => void load())
void load()
export const taskState = (): TaskLists => state
/** `f` draws the Board: it runs after every load while the Board is shown. */
export const onTaskState = (f: () => void): void => void (told = f)

const drafts = new Map<string, string>() // folder -> what is typed at the top; kept while another tab is shown
type Form = { n: number; what: 'edit' | 'delete' | 'back'; text: string; was: string } // was: the text it began with
const forms = new Map<string, Form>() // folder -> the one open in a card; kept like the drafts, until it is saved or cancelled
const FROM = { edit: 'todo', delete: 'todo', back: 'review' } as const

export interface TasksPart { node: HTMLElement; paint(list: TaskList): void; stop(): void }
export function tasksPart(): TasksPart {
  let list: TaskList | undefined
  let busy = false
  const form = (): Form | undefined => forms.get(list!.folder)
  const cards = new Map<number, HTMLElement>()
  const guard = approveGuard(() => rest())

  const node = make('div', 'b-tasks')
  const top = make('form', 'b-add')
  const box = make('div', 'c-box')
  const ta = area('Text of the new task', 'Write a task…')
  const add = make('button', 'btn', 'Add a task')
  box.append(ta, add)
  const about = make('p', 'b-why')
  const said = make('p', 'b-said')
  said.setAttribute('role', 'status')
  top.append(box, about, said)
  const board = make('div', 'b-board')
  const cols = STATES.map((name) => {
    const col = make('section', 'b-col')
    const h = make('h2', '', COLS[name][0])
    const num = make('span')
    h.append(num)
    const none = make('p', 'b-empty', COLS[name][1])
    const box = make('div')
    col.append(h, none, box)
    board.append(col)
    return { name, num, none, box }
  })
  node.append(top, board)

  function area(label: string, placeholder = ''): HTMLTextAreaElement {
    const t = make('textarea', 'field')
    t.rows = 1
    t.maxLength = TASK_MAX
    t.placeholder = placeholder
    t.setAttribute('aria-label', label)
    return t
  }
  /** Enter does what `go` says; Shift and Enter make a new line. */
  const onEnter = (t: HTMLTextAreaElement, go: () => void): void => {
    t.onkeydown = (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
      e.preventDefault()
      if (!e.repeat) go()
    }
  }

  ta.oninput = () => {
    drafts.set(list!.folder, ta.value)
    setText(said, '')
    add.disabled = !ta.value.trim()
  }
  onEnter(ta, () => top.requestSubmit())
  top.onsubmit = (e) => {
    e.preventDefault()
    const { folder } = list!
    const text = ta.value.trim()
    if (!text || busy) return
    busy = true
    void window.wall.taskAdd(folder, text).catch(() => 'Could not save it. Your text is still here.').then(async (why) => {
      busy = false
      if (!why && drafts.get(folder)?.trim() === text) drafts.delete(folder)
      setText(said, why || 'Added to To do.')
      if (top.contains(document.activeElement) || document.activeElement === document.body) ta.focus() // else the owner is typing elsewhere
      await load()
    })
  }

  const send = (n: number, what: TaskPress): void => {
    const t = list!.tasks.find((x) => x.n === n) // as it is shown now
    if (busy || !t) return
    busy = true
    const { folder } = list!
    const f = form()?.n === n ? form() : undefined
    const text = f?.text
    void window.wall.taskPress(n, t.changed, what, text).catch(() => false).then(async (ok) => {
      busy = false
      if (ok && f && f.text === text) forms.delete(folder) // not what was typed since
      setText(said, ok ? SAID[what] : 'Not done: the task has changed, or it could not be saved. Look again.')
      await load()
    })
  }
  const press = (t: SharedTask, what: TaskPress) => (e: MouseEvent): void => void (guard.blocks(e) || send(t.n, what))
  const open = (t: SharedTask, what: Form['what']): void => {
    const other = form()
    if (other && other.text !== other.was) return setText(said, 'Save or cancel the other one first.')
    const was = what === 'edit' ? t.text : ''
    forms.set(list!.folder, { n: t.n, what, text: was, was })
    setText(said, '')
    paint(list!)
    cards.get(t.n)?.querySelector<HTMLElement>(what === 'delete' ? '.b-keep' : 'textarea')?.focus()
  }
  const cancel = (n: number): void => {
    forms.delete(list!.folder)
    paint(list!)
    const c = cards.get(n)
    ;(c?.querySelector<HTMLElement>('.b-first') ?? c?.querySelector<HTMLElement>('button.b-by') ?? ta).focus()
  }

  const row = (...b: HTMLElement[]): HTMLElement => {
    const r = make('div', 'b-acts')
    r.append(...b)
    return r
  }
  /** A button that changes the task: it rests while the cards move. */
  const act = (cls: string, text: string, label: string, fn: (e: MouseEvent) => void): HTMLButtonElement => {
    const b = button(`btn b-act ${cls}`, text, fn)
    b.setAttribute('aria-label', label)
    b.setAttribute('aria-disabled', String(guard.resting())) // not `disabled`: keyboard focus stays on it
    return b
  }
  const plain = (cls: string, text: string, label: string, fn: () => void): HTMLButtonElement => {
    const b = button(`btn ${cls}`, text, fn)
    b.setAttribute('aria-label', label)
    return b
  }
  /** Agents' words, always set as text. */
  const words = (text: string, cls = ''): HTMLElement => {
    const p = make('p', `b-words ${cls}`, text)
    p.dir = 'auto'
    return p
  }

  const noteOf = ({ note }: SharedTask): HTMLElement[] =>
    !note ? [] : note.by === 'kitchen' ? [make('p', 'b-why', note.text)] : [make('p', 'b-why', note.by === 'owner' ? 'You wrote:' : `Note from ${note.by}:`), words(note.text, 'b-note')]

  /** The sentence that belongs to a button, read out with it. */
  const say = (t: SharedTask, b: HTMLElement, text: string): HTMLElement => {
    const p = make('p', 'b-why', text)
    p.id = `b-say-${t.n}`
    b.setAttribute('aria-describedby', p.id)
    return p
  }

  function asking(t: SharedTask, f: Form): HTMLElement[] {
    const back = plain('b-keep', f.what === 'delete' ? 'Keep' : 'Cancel', `${f.what === 'delete' ? 'Keep' : 'Cancel'}: ${t.text}`, () => cancel(t.n))
    if (f.what === 'delete') return [words(t.text), make('p', 'b-why', 'Delete this task for good?'), row(act('danger', 'Delete', `Delete for good: ${t.text}`, press(t, 'delete')), back)]
    const x = area(f.what === 'edit' ? 'Text of the task' : 'Why it goes back (optional)', f.what === 'edit' ? '' : 'Why? (optional)')
    x.value = f.text
    x.oninput = () => (f.text = x.value)
    const yes = act('main', f.what === 'edit' ? 'Save' : 'Back to To do', `${f.what === 'edit' ? 'Save' : 'Back to To do'}: ${t.text}`, press(t, f.what))
    onEnter(x, () => (guard.resting() ? setText(said, 'Something here has just changed. Look, then press Enter again.') : yes.hidden || send(t.n, f.what)))
    x.addEventListener('keydown', (e) => e.key === 'Escape' && !e.isComposing && (e.stopPropagation(), cancel(t.n)))
    const moved = make('p', 'b-moved')
    moved.setAttribute('role', 'status')
    return [...(f.what === 'edit' ? [] : [words(t.text), make('div', 'b-notes')]), x, moved, ...(f.what === 'edit' ? [] : [say(t, yes, 'The agent is not told.')]), row(yes, back)]
  }

  function fill(t: SharedTask): HTMLElement[] {
    const f = form()
    if (f?.n === t.n) return asking(t, f)
    const out = [words(t.text), make('p', 'b-why', t.by ? `Added by ${t.by}` : 'Added by you')]
    if (t.agent && (t.state === 'doing' || t.state === 'review')) {
      const { id, name } = t.agent
      const a = getAgents().get(id)
      const by = a ? button('b-by', '', () => openAgent(id)) : make('div', 'b-by')
      by.append(picture(id), make('span', '', a?.title ?? name))
      if (a) by.setAttribute('aria-label', `Open ${a.title}, on ${t.text}`)
      out.push(by)
    }
    if (t.state === 'todo' || t.state === 'review') out.push(...noteOf(t))
    if (t.state === 'todo')
      out.push(row(plain('b-first', 'Edit', `Edit ${t.text}`, () => open(t, 'edit')), plain('', 'Delete', `Delete ${t.text}`, () => open(t, 'delete'))))
    if (t.state === 'doing') {
      const b = act('', 'Take back', `Take back ${t.text}`, press(t, 'take'))
      out.push(make('p', 'b-why b-life'), say(t, b, 'Take back moves it to To do. The agent is not told.'), b)
    }
    if (t.state === 'review') {
      const b = act('main', 'Done', `Done: ${t.text}`, press(t, 'done'))
      out.push(
        say(t, b, 'Done moves it to Done. The agent is not told and gets no permission.'),
        row(b, plain('b-first', 'Back to To do', `Back to To do: ${t.text}`, () => open(t, 'back')))
      )
    }
    return out
  }

  /** Its column; a card with an open form stays where that was opened. */
  const shownIn = (t: SharedTask): SharedTask['state'] => (form()?.n === t.n ? FROM[form()!.what] : t.state)

  function card(t: SharedTask): HTMLElement {
    const a = t.agent && getAgents().get(t.agent.id)
    const f = form()?.n === t.n ? form()! : undefined
    // a card being typed in is built once: a new text box would lose the cursor, and half-typed letters (IME)
    const sig = f ? f.what : JSON.stringify([t, a && [a.title, a.model, lookOf(a.id)]])
    let c = cards.get(t.n)
    if (!c) cards.set(t.n, (c = make('div')))
    if (c.dataset.sig !== sig) {
      c.dataset.sig = sig
      c.className = `b-card is-${shownIn(t)}`
      c.replaceChildren(...fill(t))
    }
    const moved = c.querySelector('.b-moved')
    if (moved) {
      const gone = t.state !== FROM[f!.what]
      setText(moved, gone ? 'The task has moved on, so this cannot be saved. Copy your text if you need it, then press Cancel.' : '')
      const yes = c.querySelector<HTMLElement>('.b-act')!
      if (gone && yes === document.activeElement) c.querySelector<HTMLElement>('.b-keep')!.focus()
      yes.hidden = gone
      c.querySelector('.b-notes')?.replaceChildren(...noteOf(t))
    }
    const life = c.querySelector('.b-life')
    if (life) setText(life, lastSign([...getAgents().values()], t.agent!.id, Date.now()))
    return c
  }
  function rest(): void {
    node.querySelectorAll('.b-act').forEach((b) => b.setAttribute('aria-disabled', String(guard.resting())))
  }

  function paint(next: TaskList): void {
    if (list?.folder !== next.folder) {
      list = next
      cards.clear()
      setText(said, '')
      about.replaceChildren('Chefs look here when you ask them to: “take a task from the shared list”.', next.home ? ' Sessions in your home folder share this list.' : '')
    }
    list = next
    const draft = drafts.get(next.folder) ?? ''
    if (ta.value !== draft) ta.value = draft
    add.disabled = !draft.trim()
    const f = form()
    const on = next.tasks.find((t) => t.n === f?.n)
    if (f && (!on || (f.what === 'delete' && on.state !== 'todo'))) forms.delete(next.folder)
    guard.cards(JSON.stringify([next.folder, form()?.n, form()?.what, next.tasks.map((t) => [t.n, t.changed])])) // what decides where each button sits
    const was = document.activeElement as HTMLElement | null
    const at = was && board.contains(was) ? [...cards].find(([, c]) => c.contains(was))?.[0] : undefined
    const label = was?.getAttribute('aria-label')
    for (const n of cards.keys()) if (!next.tasks.some((t) => t.n === n)) cards.delete(n)
    for (const c of cols) {
      const mine = next.tasks.filter((t) => shownIn(t) === c.name)
      setText(c.num, String(mine.length))
      c.none.hidden = !!mine.length
      place(c.box, mine.map(card))
    }
    rest()
    if (at === undefined || (document.activeElement === was && was!.isConnected)) return
    // the same button again, else one of that card that changes nothing, else the box at the top
    const c = cards.get(at)
    ;([...(c?.querySelectorAll<HTMLElement>('button, textarea') ?? [])].find((b) => b.getAttribute('aria-label') === label) ?? c?.querySelector<HTMLElement>('button.b-by, .b-first') ?? ta).focus()
  }
  const clock = setInterval(() => list && paint(list), 30_000) // the last sign of life
  return {
    node,
    paint,
    stop() {
      guard.stop()
      clearInterval(clock)
    }
  }
}

/** The Board's page while the file cannot be opened. */
export function closedEl(): HTMLElement {
  const none = make('div', 'b-none')
  none.append(make('h2', '', 'The shared tasks cannot be opened'), make('p', '', 'The plans still work. If this stays, restart Kitchen.'))
  return none
}
