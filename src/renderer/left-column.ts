import type { Agent, BulletinIssue, PlanUpdate, RoomAsk, Todo } from '../shared/types'
import { backLine, needNotes, problemLine } from './bulletin-model'
import { faceEl } from './face'
import { icon } from './icons'
import { projectName, statusSummary, STATUS_WORD } from './tree-model'
import { approveGuard } from './approve-guard'
import { PAUSE } from './room-model'
import { AI_FREE, aiFree, aiTo } from '../shared/ais'
import { BACKGROUND } from './grid-layout'
import { listedTodos, needsYou, sessionGroups, todoSubline, type Need, type SessionGroup } from './sidebar-model'

const $ = (id: string): HTMLElement => document.getElementById(id)!
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}
export const setText = (e: Node, t: string): void => void (e.textContent !== t && (e.textContent = t))
const setAttr = (e: Element, k: string, v: string): void => void (e.getAttribute(k) !== v && e.setAttribute(k, v))
export const button = (cls: string, text: string, fn: (e: MouseEvent) => void, key = ''): HTMLButtonElement => {
  const b = el('button', cls, text)
  b.type = 'button'
  b.onclick = fn
  if (key) b.dataset.k = key
  return b
}
/** Make `parent` hold exactly `els`, touching only what is out of place. */
export function place(parent: HTMLElement, els: HTMLElement[]): void {
  const keep = new Set(els)
  for (const c of [...parent.children]) if (!keep.has(c as HTMLElement)) c.remove()
  els.forEach((e, i) => parent.children[i] !== e && parent.insertBefore(e, parent.children[i] ?? null))
}
/** The row for `id`, built once and updated in place ever after. */
function rowOf<R>(rows: Map<string, R>, id: string, build: () => R): R {
  let r = rows.get(id)
  if (!r) rows.set(id, (r = build()))
  return r
}
const prune = (rows: Map<string, unknown>, seen: Set<string>): void => {
  for (const id of rows.keys()) if (!seen.has(id)) rows.delete(id)
}
/** Swap the portrait only when the look or company changed. */
export function setFace(old: HTMLElement, a: Agent, size: 24 | 48 = 24): HTMLElement {
  const f = faceEl(a, size)
  if (f.isEqualNode(old)) return old
  old.replaceWith(f)
  return f
}

// Moving, removing, hiding or disabling a control drops keyboard focus: put it back, or on the nearest button that does nothing irreversible when pressed.
function keepFocus(draw: () => void): void {
  const left = $('left')
  const was = document.activeElement as HTMLElement
  if (!left.contains(was)) return draw()
  const safe = (): HTMLElement[] => [...left.querySelectorAll<HTMLElement>('button:not(.btn, :disabled)')].filter((b) => b.offsetParent)
  const at = safe().filter((b) => b.compareDocumentPosition(was) & Node.DOCUMENT_POSITION_FOLLOWING).length
  draw()
  if (left.contains(was) && was.offsetParent && !was.matches(':disabled')) {
    if (document.activeElement !== was) was.focus({ preventScroll: true })
    return
  }
  const now = safe()
  now[Math.min(at, now.length - 1)]?.focus()
}

// ---- data ----
let agents: Agent[] = []
let openIds = new Set<string>() // agents with an open panel
let openAgent: (id: string) => void = () => {}
let showBoard: (lead: string) => void = () => {}
let todos: Todo[] = []
const plans = new Map<string, PlanUpdate>() // by head chef
const dataListeners: (() => void)[] = []
/** Fires after showPlans / showTodos store new data. */
export const onLeftData = (cb: () => void): (() => void) => {
  dataListeners.push(cb)
  return () => void dataListeners.splice(dataListeners.indexOf(cb) >>> 0, 1)
}
export const allTodos = (): Todo[] => todos
/** Every head chef's plan, in the order they were first seen. */
export const chefPlanList = (): PlanUpdate[] => [...plans.values()]

function draw(): void {
  keepFocus(() => (drawNeeds(), drawAgents(), drawTodos()))
  if (tipFor && !tipFor.isConnected) hideTip()
}
export function drawSidebar(all: Agent[], open: string[], onOpen: (id: string) => void, onBoard: (lead: string) => void): void {
  agents = all
  openIds = new Set(open)
  openAgent = onOpen
  showBoard = onBoard
  draw()
}
export function showPlans(updates: PlanUpdate[]): void {
  for (const u of updates) u.plan ? plans.set(u.lead, u) : plans.delete(u.lead)
  approving.clear()
  draw()
  dataListeners.slice().forEach((f) => f())
}
export function showTodos(list: Todo[]): void {
  todos = list
  approving.clear()
  draw()
  dataListeners.slice().forEach((f) => f())
}

// ---- needs you ----
interface NeedRow {
  li: HTMLElement
  who: HTMLElement
  face: HTMLElement
  name: HTMLElement
  question: HTMLElement
  answer: HTMLButtonElement
  elsewhere: HTMLElement
  go: HTMLButtonElement
  ready: HTMLElement
  approve: HTMLButtonElement
  acts: HTMLElement
  need: Need
}
const needRows = new Map<string, NeedRow>()
const approving = new Set<string>() // Approve stays off after a click until the next update
const guard = approveGuard(draw)
const approvalKey = (n: Need): string => `${n.id}\n${n.approval?.task}`

function buildNeed(n: Need): NeedRow {
  const see = button('btn', 'See on Board', () => r.need.approval && showBoard(r.need.id))
  const r: NeedRow = {
    li: el('li', 'need'),
    who: el('div', 'who'),
    face: el('span'),
    name: el('span', 'nm'),
    question: el('p'),
    answer: button('btn main', 'Answer', () => r.need.agent && openAgent(r.need.agent.id)),
    elsewhere: el('p', 'quiet', 'Answer it in its own window.'),
    go: button('btn', 'Go to agent', () => r.need.agent && openAgent(r.need.agent.id)),
    ready: el('p'),
    approve: button('btn main', 'Approve', (e) => {
      const a = r.need.approval
      if (!a || guard.blocks(e)) return
      approving.add(approvalKey(r.need))
      if (r.approve === document.activeElement) see.focus() // a disabled button cannot hold focus
      r.approve.disabled = true
      window.wall.approve(r.need.id, a.task)
    }),
    acts: el('div', 'acts'),
    need: n
  }
  r.approve.title = 'Tells the agent you approve this step'
  r.who.append(r.face, r.name)
  r.acts.append(r.approve, see)
  r.li.append(r.who, r.question, r.answer, r.elsewhere, r.go, r.ready, r.acts)
  return r
}

/** The owner's answer to a chef's question for an AI: where it goes and the two buttons, under its whole text. */
export function askParts(a: RoomAsk, guard: ReturnType<typeof approveGuard>): { goes: HTMLElement; failed: HTMLElement; acts: HTMLElement; send: HTMLButtonElement } {
  const failed = el('p')
  failed.setAttribute('role', 'status')
  failed.hidden = true
  const answer = (yes: boolean) => (e: MouseEvent): void => {
    if (guard.blocks(e)) return
    void window.wall.roomAsk(a.post, a.ai, yes).catch(() => false).then((ok) => {
      failed.hidden = ok
      setText(failed, ok ? '' : 'It could not be done. Try once more.')
    })
  }
  const send = button('btn main', 'Send', answer(true))
  send.setAttribute('aria-label', `Send to ${a.name}`)
  setAttr(send, 'aria-disabled', String(guard.resting()))
  const acts = el('div', 'acts')
  acts.append(send, button('btn', 'Don’t send', answer(false)))
  return { goes: el('p', '', `Goes to ${aiTo(a.ai)}, only this text, ${a.text.length.toLocaleString()} letters.${aiFree(a.ai) ? ` ${AI_FREE}` : ''}`), failed, acts, send }
}
const askKey = (a: RoomAsk): string => `${a.post} ${a.ai}`

// the Everyone room's question: one card more, of no agent
let paused = false
let showRoom: () => void = () => {}
export const onShowRoom = (f: () => void): void => void (showRoom = f)
export function showRoomNeeds(on: boolean, now: RoomAsk[]): void {
  if (on === paused && JSON.stringify(now.map(askKey)) === JSON.stringify(asks.map(askKey))) return
  if (on !== paused) setText(pauseText, PAUSE.text)
  paused = on
  asks = now
  draw()
}
let asks: RoomAsk[] = []
const askRows = new Map<string, { li: HTMLElement; send: HTMLButtonElement }>()
function drawAsk(a: RoomAsk): HTMLElement {
  const r = rowOf(askRows, askKey(a), () => {
    const li = el('li', 'need')
    const { goes, failed, acts, send } = askParts(a, guard)
    const words = el('div', 'ask-tx', a.text)
    words.dir = 'auto'
    words.tabIndex = 0 // a long one scrolls
    words.setAttribute('role', 'region')
    words.setAttribute('aria-label', `What ${a.from} wants to send`)
    li.className = 'need ask'
    li.append(el('strong', '', `${a.from} wants to ask ${a.name}`), words, goes, failed, acts)
    return { li, send }
  })
  setAttr(r.send, 'aria-disabled', String(guard.resting()))
  return r.li
}
const pauseCard = el('li', 'need')
const pauseText = el('p', '', PAUSE.text)
const goOn = button('btn main', PAUSE.go, (e) => guard.blocks(e) || answerRoom('continue'))
{
  const acts = el('div', 'acts')
  acts.append(goOn, button('btn', PAUSE.end, (e) => guard.blocks(e) || answerRoom('end')), button('btn', 'See the room', () => showRoom()))
  pauseText.setAttribute('role', 'status')
  pauseCard.append(el('strong', '', PAUSE.title), pauseText, acts)
}
/** The card goes when the room says that the answer is saved. */
const answerRoom = (what: 'continue' | 'end'): void => void window.wall.roomGo(what).catch(() => false).then((ok) => ok || setText(pauseText, PAUSE.failed))

// what needs the owner on the Bulletin and is no entry of its own yet
let issues: BulletinIssue[] = []
let showNote: (key: string) => void = () => {}
export const onShowNote = (f: (key: string) => void): void => void (showNote = f)
export function showNotes(list: BulletinIssue[]): void {
  issues = list
  draw()
}
// shared tasks in review: one line for each project
let reviews: { id: string; text: string }[] = []
export function showReviews(list: typeof reviews): void {
  if (JSON.stringify(list) === JSON.stringify(reviews)) return
  reviews = list
  draw()
}
const reviewRows = new Map<string, { li: HTMLElement; line: HTMLElement; go: HTMLButtonElement }>()

const noteRows = new Map<string, { li: HTMLElement; name: HTMLElement; line: HTMLElement; go: HTMLButtonElement }>()

let needs: Need[] = []
/** The entries under Needs you as last drawn: the Bulletin shows these, so both counts come from one place. */
export const shownNeeds = (): Need[] => needs
function drawNeeds(): void {
  needs = needsYou(agents, todos, [...plans.values()])
  const notes = needNotes(issues, needs)
  const n = needs.length + notes.length + reviews.length + (paused ? 1 : 0) + asks.length
  $('left-needs').hidden = !n
  setText($('needs-count'), String(n))
  setText($('status'), statusSummary(agents, n))
  // the only live words of the status bar: the counts beside them are not worth announcing
  setText($('need-say'), n ? `${n} ${n === 1 ? 'needs' : 'need'} you` : '')
  guard.cards(JSON.stringify([paused, asks.map(askKey), needs.map((n) => [n.id, n.waiting, n.question, n.approval, n.agent?.kind]), notes.map((n) => n.key), reviews])) // kind: a card gains rows with it
  setAttr(goOn, 'aria-disabled', String(guard.resting()))
  place($('needs-list'), [
    ...needs.map((n) => {
      const r = rowOf(needRows, n.id, () => buildNeed(n))
      const launched = n.agent?.kind === 'launched'
      r.need = n
      r.who.hidden = !n.agent
      if (n.agent) r.face = setFace(r.face, n.agent)
      setText(r.name, n.agent?.title ?? '')
      setText(r.question, n.question ?? 'Waiting for your answer')
      r.question.hidden = !n.waiting
      r.answer.hidden = !n.waiting || !launched
      setAttr(r.answer, 'aria-label', `Answer ${n.agent?.title}`)
      r.elsewhere.hidden = !n.waiting || launched
      r.go.hidden = !n.waiting || launched || !n.agent
      setAttr(r.go, 'aria-label', `Go to ${n.agent?.title}`)
      r.ready.hidden = r.acts.hidden = !n.approval
      if (n.approval) {
        setText(r.ready, `“${n.approval.task}” is ready for your approval.${n.approval.more ? ` ${n.approval.more} more on the Board.` : ''}`)
        setAttr(r.approve, 'aria-label', `Approve ${n.approval.task}`)
        r.approve.disabled = approving.has(approvalKey(n))
        setAttr(r.approve, 'aria-disabled', String(guard.resting())) // not `disabled`: keyboard focus stays on it
      }
      return r.li
    }),
    ...notes.map(({ key, issue }) => {
      const r = rowOf(noteRows, key, () => {
        const x = { li: el('li', 'need'), name: el('strong', 'nm'), line: el('p'), go: button('btn', 'See the note', () => showNote(key)) }
        x.name.dir = 'auto'
        const who = el('div', 'who')
        who.append(x.name)
        const acts = el('div', 'acts')
        acts.append(x.go)
        x.li.append(who, x.line, acts)
        return x
      })
      const asked = issue!.messages[0]?.text ?? ''
      setText(r.name, asked)
      setText(r.line, issue!.help && ['failed', 'back'].includes(issue!.help.at) ? problemLine(issue!) : backLine(issue!))
      setAttr(r.go, 'aria-label', `See the note: ${asked.slice(0, 80)}`)
      return r.li
    }),
    ...reviews.map(({ id, text }) => {
      const r = rowOf(reviewRows, id, () => {
        const x = { li: el('li', 'need'), line: el('p'), go: button('btn', 'See on Board', () => showBoard(id)) }
        x.li.append(x.line, x.go)
        return x
      })
      setText(r.line, text)
      setAttr(r.go, 'aria-label', `See on Board: ${text}`)
      return r.li
    }),
    ...(paused ? [pauseCard] : []),
    ...asks.map(drawAsk)
  ])
  prune(askRows, new Set(asks.map(askKey)))
  prune(reviewRows, new Set(reviews.map((r) => r.id)))
  prune(noteRows, new Set(notes.map((n) => n.key)))
  prune(needRows, new Set(needs.map((n) => n.id)))
}

// ---- agents ----
interface AgentRow { b: HTMLButtonElement; face: HTMLElement; name: HTMLElement; mark: HTMLElement }
interface GroupRow { box: HTMLElement; head: HTMLButtonElement; name: HTMLElement; list: HTMLElement }
const agentRows = new Map<string, AgentRow>()
/** This agent's row, unless its project is folded. */
export const agentRow = (id: string): HTMLElement | undefined => (agentRows.get(id)?.b.isConnected ? agentRows.get(id)!.b : undefined)
const groupRows = new Map<string, GroupRow>()
const folded = new Set<string>([BACKGROUND]) // project tabs; remembered while the app is open
const noAgents = el('p', 'none', 'No agents yet. A project appears here when an agent works in its folder.')
/** The state mark beside an agent's name (class "st"). */
export function setMark(mark: HTMLElement, s: Agent['status']): void {
  if (mark.dataset.s === s) return
  mark.dataset.s = s
  mark.replaceChildren(s === 'needs-you' ? icon('bell') : s === 'done' ? icon('check') : el('i'))
}

function drawAgent(a: Agent, lead: boolean): HTMLElement {
  const r = rowOf(agentRows, a.id, () => {
    const x: AgentRow = { b: button('arow', '', () => openAgent(a.id)), face: faceEl(a, 24), name: el('span', 'nm'), mark: el('span', 'st') }
    x.b.append(x.face, x.name, x.mark)
    return x
  })
  r.face = setFace(r.face, a)
  setText(r.name, a.title)
  r.b.classList.toggle('lead', lead)
  setMark(r.mark, a.status)
  setAttr(r.b, 'aria-label', `${a.title}, ${STATUS_WORD[a.status].toLowerCase()}`)
  if (openIds.has(a.id)) setAttr(r.b, 'aria-current', 'true')
  else r.b.removeAttribute('aria-current')
  return r.b
}

/** One heading per project, with every session of it underneath. */
function drawGroup([key, sessions]: [string, SessionGroup[]]): HTMLElement {
  const r = rowOf(groupRows, key, () => {
    const x: GroupRow = {
      box: el('div', 'group'),
      head: button('grp', '', () => {
        if (!folded.delete(key)) folded.add(key)
        draw()
      }),
      name: el('span', 'nm'),
      list: el('div')
    }
    x.head.append(x.name, icon('chev'))
    x.box.append(x.head, x.list)
    return x
  })
  const helpers = sessions.reduce((n, s) => n + s.agents.length - 1, 0)
  const open = !folded.has(key)
  const tab = projectName(key)
  const bg = key === BACKGROUND // folds away whole: there can be hundreds, and none of them is a head chef to watch
  const hidden = bg ? sessions.length + helpers : helpers
  const noun = bg ? 'job' : 'cook'
  setText(r.name, open || !hidden ? tab : `${tab}, ${hidden} ${noun}${hidden === 1 ? '' : 's'}`)
  r.head.disabled = !hidden // head chefs alone have nothing to fold away
  setAttr(r.head, 'aria-expanded', String(open))
  place(r.list, sessions.flatMap((s) => (open ? s.agents : bg ? [] : s.agents.slice(0, 1)).map((a, i) => drawAgent(a, i === 0))))
  return r.box
}

function drawAgents(): void {
  const groups = sessionGroups(agents)
  const shown = groups.flatMap((g) => g.agents.map((a) => a.id))
  setText($('tree-count'), shown.length ? String(shown.length) : '')
  const projects = new Map<string, SessionGroup[]>()
  for (const g of groups) projects.set(g.tab, [...(projects.get(g.tab) ?? []), g])
  place($('groups'), groups.length ? [...projects].map(drawGroup) : [noAgents])
  prune(groupRows, new Set(projects.keys()))
  prune(agentRows, new Set(shown))
}

// ---- your to-dos ----
interface TodoRow {
  li: HTMLElement
  box: HTMLInputElement
  tx: HTMLButtonElement
  text: HTMLElement
  sub: HTMLElement
  more: HTMLElement
  from: HTMLElement
  fromName: HTMLElement
  note: HTMLInputElement
  sessionId?: string
}
const drafts = new Map<string, string>() // typed notes survive a redraw
const todoRows = new Map<string, TodoRow>()
let openTodo = '' // the to-do shown in full
let todosOpen = true
$('todos-h').onclick = () => {
  todosOpen = !todosOpen
  draw()
}

function buildTodo(id: string): TodoRow {
  const hit = el('label', 'hit')
  const r: TodoRow = {
    li: el('li', 'todo'),
    box: el('input', 'check'),
    tx: button('tx', '', () => {
      openTodo = openTodo === id ? '' : id
      draw()
    }),
    text: el('span'),
    sub: el('span', 's'),
    more: el('div', 'more'),
    from: el('div', 'from'),
    fromName: el('span', 'nm'),
    note: el('input', 'field')
  }
  r.box.type = 'checkbox'
  hit.onclick = (e) => void (e.detail > 1 && e.preventDefault()) // a double-click must not open and tick
  r.box.onchange = () => {
    // text that is cut off on screen is opened first: nobody ticks what they have not been shown
    if (openTodo !== id && r.text.scrollHeight > r.text.clientHeight + 1) {
      r.box.checked = false
      openTodo = id
      draw()
      return setText($('need-say'), 'Opened. Read it, then tick again.')
    }
    if (r.box === document.activeElement) r.tx.focus() // a disabled box cannot hold focus
    r.box.disabled = true
    window.wall.tick(id, r.note.value.trim() || undefined)
    drafts.delete(id)
  }
  r.note.placeholder = 'Note (optional)'
  r.note.setAttribute('aria-label', 'Note to send when ticked')
  r.note.oninput = () => drafts.set(id, r.note.value)
  hit.append(r.box)
  r.tx.append(r.text)
  r.from.append(r.fromName, button('btn', 'Go to agent', () => r.sessionId && openAgent(r.sessionId)))
  r.more.append(r.from, r.note)
  r.li.append(hit, r.tx, r.sub, r.more)
  return r
}

function drawTodo(t: Todo): HTMLElement {
  const r = rowOf(todoRows, t.id, () => buildTodo(t.id))
  const open = openTodo === t.id
  const from = t.sessionId ? agents.find((a) => a.id === t.sessionId) : undefined
  r.sessionId = t.sessionId
  setText(r.text, t.text)
  setAttr(r.box, 'aria-label', `Done: ${t.text}`)
  if (t.done) r.box.checked = true
  r.box.disabled = r.box.checked // a ticked box stays locked until main answers
  r.li.classList.toggle('open', open)
  r.li.classList.toggle('pending', !!t.done)
  setAttr(r.tx, 'aria-expanded', String(open))
  const draft = drafts.get(t.id) ?? t.note ?? ''
  if (r.note !== document.activeElement && r.note.value !== draft) r.note.value = draft
  const sub = todoSubline(t, !open && !!draft)
  setText(r.sub, sub)
  r.sub.hidden = !sub
  r.sub.classList.toggle('lost', t.delivery === 'not-delivered')
  r.more.hidden = !open
  r.from.hidden = !from
  setText(r.fromName, from ? `From ${from.title}` : '')
  r.note.hidden = !!t.done
  return r.li
}

function drawTodos(): void {
  const listed = listedTodos(todos)
  $('left-todos').hidden = !listed.length
  $('left-todos').classList.toggle('folded', !todosOpen)
  setAttr($('todos-h'), 'aria-expanded', String(todosOpen))
  $('todo-list').hidden = !todosOpen
  setText($('todos-count'), String(listed.length)) // a ticked one that still waits to be typed is listed, so it counts
  place($('todo-list'), listed.map(drawTodo))
  prune(todoRows, new Set(listed.map((t) => t.id)))
}

// ---- full names: a cut-off name shows whole on hover and on keyboard focus ----
const tip = el('div')
tip.id = 'name-tip'
tip.hidden = true
tip.setAttribute('aria-hidden', 'true') // the row's own label already has the full name
document.body.append(tip)
let tipFor: HTMLElement | null = null
function hideTip(): void {
  tipFor = null
  tip.hidden = true
}
function showTip(over: Element): void {
  const nm = over.closest('.arow, .grp, .who, .from')?.querySelector<HTMLElement>('.nm')
  if (!nm || nm.scrollWidth <= nm.clientWidth) return hideTip()
  const at = nm.getBoundingClientRect()
  const list = nm.closest('.sec-b')!.getBoundingClientRect()
  if (at.top < list.top || at.bottom > list.bottom) return hideTip() // scrolled out of sight
  tipFor = nm
  tip.textContent = nm.textContent
  tip.style.left = `${at.left - 9}px` // its text lies exactly over the cut-off name
  tip.style.top = `${at.top - 5}px`
  tip.hidden = false
}
$('left').addEventListener('mouseover', (e) => showTip(e.target as Element))
$('left').addEventListener('mouseleave', hideTip)
const tipForFocus = (): void => {
  const f = document.activeElement
  if (f && $('left').contains(f) && f.matches(':focus-visible')) showTip(f)
  else hideTip()
}
$('left').addEventListener('focusin', tipForFocus)
$('left').addEventListener('focusout', hideTip)
$('left').addEventListener('scroll', tipForFocus, true) // focus itself can scroll a row into view

$('needs-h').prepend(icon('bell'))
$('todos-h').append(icon('chev'))
