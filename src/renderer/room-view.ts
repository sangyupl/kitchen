// The Everyone room on the Chat screen.
import { getAgents } from './panels'
import { button, el as make, place, setText, askParts, showRoomNeeds } from './left-column'
import { approveGuard } from './approve-guard'
import { aiAgent, chipEl, lookOf } from './face'
import { icon } from './icons'
import { isChef, live, picture, timeEl, wordsEl } from './chat-parts'
import { labels, namedIn, PAUSE, sendNote, typedName, usedToday, wakes } from './room-model'
import { sessionGroups } from './sidebar-model'
import { aisShown, openSettings } from './settings'
import { aiTo, isAi } from '../shared/ais'
import { COMPANY, companyOf } from '../shared/kitchen'
import { ROOM_MAX } from '../shared/user-text'
import type { Agent, RoomMember, RoomMessage, RoomState } from '../shared/types'

const OFF = 'The Everyone room is off. To write here and let your agents use it, turn on Everyone room in Settings, under Agents.'
const FIRST = 100 // messages shown when the room is opened
const MORE = 200
const ABOUT = [
  'One room for all your head chefs and you. Below you read what they write to each other, and you can write to all of them at once.',
  'Naming an agent uses one of its turns. Writing without a name is free until agents read it.',
  'The agents of all your projects can read it: write nothing here that one of them should not know. It is for talk: give work to a chef in its terminal or with New request.'
]
const ABOUT_AI = 'You can also ask AIs of other companies here, such as Gemini. Press Add an AI.'

// kept while another tab is shown
let state: RoomState = { messages: [], total: 0, members: [], asks: [], pause: '', today: 0, limit: 0 }
let draft = ''
let ai = false // an AI is connected: see aisShown
let count = 0 // messages asked for; 0 while the room is not shown
let reading: { since: number; top: number } | undefined // where the owner was, if not at the end
const whole = new Set<number>() // long messages opened in full
let told: () => void = () => {}

let loading = false
let again = false
async function load(): Promise<void> {
  again = true
  if (loading) return
  loading = true
  while (again) {
    again = false
    const asked = count
    try {
      const [s, shown] = await Promise.all([window.wall.roomView(asked, asked ? reading?.since : undefined), aisShown()])
      ai = shown
      if (asked !== count) again = true // opened or closed meanwhile
      else {
        state = s
        showRoomNeeds(s.pause === 'asked', s.asks)
        told()
      }
    } catch {
      // the next change asks again
    }
  }
  loading = false
}

/** `f` draws the screen: it runs after every load. */
export function startRoom(f: () => void): void {
  told = f
  window.wall.onRoom(() => void load())
  void load()
}
export const roomPaused = (): boolean => state.pause === 'asked'
export const roomAsks = (): boolean => !!state.asks.length

export interface RoomPart { node: HTMLElement; show(on: boolean): void; paint(): void; stop(): void }
export function roomPart(): RoomPart {
  let on = false
  let first = true // not drawn since it was shown
  let known = new Set<number>()
  let sending = false

  const node = make('section', 'c-conv')
  node.setAttribute('aria-label', 'Everyone')
  const head = make('header', 'c-head')
  const all = make('span', 'face c-face big')
  all.setAttribute('aria-hidden', 'true')
  all.append(icon('users'))
  const words = make('div')
  const sub = make('p')
  words.append(make('h2', '', 'Everyone'), sub)
  const addAi = button('btn', 'Add an AI', () => void openSettings('Add an AI'))
  head.append(all, words, addAi)

  // ---- the pause ----
  const guard = approveGuard(() => paint())
  const pause = make('div', 'c-warn')
  pause.setAttribute('role', 'group')
  pause.setAttribute('aria-label', 'The agents wait for you')
  const acts = make('div', 'acts')
  const answer = (what: 'continue' | 'end') => (e: MouseEvent): void => {
    if (guard.blocks(e)) return
    ta.focus() // the buttons go
    void window.wall.roomGo(what).catch(() => false).then((ok) => {
      setText(failed, ok ? '' : PAUSE.failed)
      return load()
    })
  }
  acts.append(button('btn main', PAUSE.go, answer('continue')), button('btn', PAUSE.end, answer('end')))
  pause.append(make('strong', '', PAUSE.title), make('p', '', PAUSE.text), acts)

  // ---- messages ----
  const msgs = make('div', 'c-msgs')
  msgs.tabIndex = 0
  msgs.setAttribute('role', 'region')
  msgs.setAttribute('aria-label', 'Messages: Everyone')
  const earlier = button('btn c-earlier', 'Show earlier messages', () => {
    const below = msgs.scrollHeight - msgs.scrollTop
    count = state.messages.length + MORE
    void load().then(() => {
      msgs.scrollTop = msgs.scrollHeight - below
      if (earlier.hidden) msgs.focus({ preventScroll: true })
    })
  })
  const empty = make('div', 'c-about')
  const aboutAi = make('p', '', ABOUT_AI)
  empty.append(...ABOUT.map((t) => make('p', '', t)), aboutAi)
  const list = make('div')
  const ended = make('p', 'c-quiet', PAUSE.ended)
  msgs.append(earlier, empty, list, ended)
  const fresh = button('btn c-fresh', 'New messages', () => {
    msgs.scrollTop = msgs.scrollHeight
    msgs.focus({ preventScroll: true })
  })
  fresh.hidden = true
  const atEnd = (): boolean => msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40
  msgs.onscroll = () => {
    if (!on || first) return
    if (atEnd()) fresh.hidden = true
    reading = atEnd() || !state.messages.length ? undefined : { since: state.messages[0].n, top: msgs.scrollTop }
  }
  const say = make('p', 'sr')
  say.setAttribute('role', 'status')

  // ---- writing ----
  const form = make('form', 'c-write')
  const at = make('div', 'c-at')
  at.id = 'c-at'
  at.setAttribute('role', 'listbox')
  at.setAttribute('aria-label', 'Agents you can name')
  at.hidden = true
  const box = make('div', 'c-box')
  const ta = make('textarea', 'field')
  ta.rows = 1
  ta.maxLength = ROOM_MAX
  ta.value = draft
  for (const [k, v] of Object.entries({ haspopup: 'listbox', autocomplete: 'list', controls: 'c-at' })) ta.setAttribute('aria-' + k, v)
  const send = make('button', 'btn main', 'Send')
  box.append(ta, send)
  const note = make('p', 'c-note')
  note.setAttribute('role', 'status')
  const left = make('p', 'c-note')
  const failed = make('p', 'c-note')
  failed.setAttribute('role', 'status')
  form.append(at, box, note, left, failed)
  const off = make('p', 'c-quiet', OFF) // in place of the form
  node.append(head, pause, msgs, fresh, off, form, say)

  const chefsHere = (): number => state.members.filter((m) => !isAi(m.id)).length
  interface Hit { label: string; m?: RoomMember }
  let hits: Hit[] = []
  let sel = 0
  const suggest = (): void => {
    const typed = typedName(ta.value.slice(0, ta.selectionStart))
    const names = labels(state.members)
    const fits = (h: Hit): boolean => [h.label, h.m?.handle ?? '', ...h.label.split(' ')].some((x) => x.toLowerCase().startsWith(typed!))
    const was = hits[sel]?.label
    hits = typed === undefined || !state.members.length ? [] : [...state.members.map((m) => ({ label: names.get(m.id)!, m })), ...(chefsHere() ? [{ label: 'everyone' }] : [])].filter(fits) // last: Enter twice must not wake everybody
    sel = Math.max(0, hits.findIndex((h) => h.label === was))
    drawHits()
  }
  const drawHits = (): void => {
    if (at.hidden && hits.length) say.textContent = `${hits.length} to name. Up and Down to choose, Enter to take it.`
    at.hidden = !hits.length
    if (hits.length) ta.setAttribute('aria-activedescendant', `c-at-${sel}`)
    else ta.removeAttribute('aria-activedescendant')
    at.replaceChildren(
      ...hits.map((h, i) => {
        const o = make('div')
        o.id = `c-at-${i}`
        o.setAttribute('role', 'option')
        o.setAttribute('aria-selected', String(i === sel))
        o.onpointerdown = (e) => (e.preventDefault(), take(i)) // the text box keeps the focus
        const p = h.m ? picture(h.m.id) : make('span', 'face c-face')
        if (!h.m) (p.setAttribute('aria-hidden', 'true'), p.append(icon('users')))
        o.append(p, make('span', 'nm', h.label), make('span', 'to', h.m ? `${h.m.handle}, ${isAi(h.m.id) ? aiTo(h.m.id) : lastPart(h.m.folder)}` : `${chefsHere()} here now`))
        if (h.m) o.title = h.m.folder
        return o
      })
    )
    at.children[sel]?.scrollIntoView({ block: 'nearest' })
  }
  const shut = (): void => {
    hits = []
    drawHits()
  }
  const take = (i: number): void => {
    const end = ta.selectionStart
    ta.setRangeText(hits[i].label + ' ', end - typedName(ta.value.slice(0, end))!.length, end, 'end')
    draft = ta.value
    shut()
    drawForm()
  }
  ta.oninput = () => {
    draft = ta.value
    setText(failed, '')
    suggest()
    drawForm()
  }
  ta.onclick = suggest
  ta.onblur = shut
  ta.onkeydown = (e) => {
    if (e.isComposing) return
    if (hits.length) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (step) return (e.preventDefault(), (sel = (sel + step + hits.length) % hits.length), drawHits())
      if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) return (e.preventDefault(), take(sel))
      if (e.key === 'Escape') return (e.preventDefault(), e.stopPropagation(), shut())
    }
    if (e.key !== 'Enter' || e.shiftKey) return
    e.preventDefault()
    form.requestSubmit()
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    const text = draft.trim()
    if (!text || sending || send.disabled) return
    sending = true
    drawForm()
    window.wall
      .roomSend(text, namedIn(text, state.members))
      .catch(() => false)
      .then((ok) => {
        sending = false
        if (!ok) setText(failed, 'Could not send it. Your text is still here.')
        else {
          if (draft.trim() === text) draft = ''
          reading = undefined
          msgs.scrollTop = msgs.scrollHeight
        }
        paint()
        void load()
      })
  }

  // ---- drawing ----
  const drawn = new Map<number, HTMLElement>()
  const message = (m: RoomMessage): HTMLElement => {
    const ai = !!m.from && isAi(m.from.id)
    const a = m.from && (ai ? aiAgent(m.from.id) : getAgents().get(m.from.id))
    // after /clear a chef is not busy: it waits for the owner
    const under = wakes(m.named, state.limit, state.members.map((x) => (x.reach === 'busy' && getAgents().get(x.id)?.fresh ? { ...x, reach: 'start' as const } : x)))
    const waits = state.asks.filter((x) => x.post === m.n)
    const sig = JSON.stringify([under, waits.map((x) => x.ai), a && lookOf(a.id), a?.model, whole.has(m.n)])
    let e = drawn.get(m.n)
    if (e?.dataset.sig === sig) return e
    const focused = e?.contains(document.activeElement)
    if (!e) drawn.set(m.n, (e = make('article', 'c-msg')))
    e.dataset.sig = sig
    const by = make('div', 'by')
    by.append(make('strong', '', !m.from ? 'You' : m.from.helper ? `Helper of ${m.from.name}` : m.from.name))
    if (m.from) {
      const folder = make('span', '', `in ${lastPart(m.from.folder)}`)
      folder.title = m.from.folder
      by.append(make('span', '', m.from.handle), chipEl(a ?? ({ kind: 'outside' } as Agent)), ...(ai ? [make('span', '', aiTo(m.from.id))] : [make('span', '', COMPANY[a ? companyOf(a) : 'claude'].name), folder]))
    }
    by.append(timeEl(m.at))
    e.replaceChildren(
      picture(m.from?.id),
      by,
      ...wordsEl(m.text, whole.has(m.n) || !!waits.length, () => {
        if (!whole.delete(m.n)) whole.add(m.n)
        message(m).querySelector<HTMLElement>('.c-more')?.focus({ preventScroll: true })
      }).slice(0, waits.length ? 1 : 2), // the owner decides about the whole text
      ...under.map((x) => make('p', 'under', `${x.what}: ${x.who}`)),
      ...waits.map((x) => {
        const box = make('div', 'c-ask')
        const { goes, failed, acts } = askParts(x, guard)
        box.setAttribute('role', 'group')
        box.setAttribute('aria-label', `${x.from} wants to ask ${x.name}`)
        box.append(make('strong', '', `Wants to ask ${x.name}`), goes, failed, acts)
        return box
      })
    )
    if (focused && !e.contains(document.activeElement)) (e.querySelector<HTMLElement>('.c-more') ?? msgs).focus({ preventScroll: true })
    return e
  }
  const drawMessages = (end: boolean): void => {
    const old = known
    known = new Set(state.messages.map((m) => m.n))
    for (const n of drawn.keys()) if (!known.has(n)) drawn.delete(n)
    place(list, state.messages.map(message))
    earlier.hidden = state.total <= state.messages.length
    empty.hidden = !!state.messages.length
    ended.hidden = state.pause !== 'ended'
    if (first) {
      if (!state.messages.length) return
      first = false
      msgs.scrollTop = reading?.top ?? msgs.scrollHeight
      return
    }
    const last = Math.max(0, ...old)
    const news = state.messages.filter((m) => m.n > last)
    if (end) msgs.scrollTop = msgs.scrollHeight
    else if (news.length) fresh.hidden = false
    const from = news.findLast((m) => m.from)?.from
    if (from) say.textContent = `New message from ${from.name}`
  }
  const drawForm = (): void => {
    if (ta.value !== draft) ta.value = draft
    const chefs = sessionGroups([...getAgents().values()]).flatMap((g) => g.agents[0]).filter((a) => isChef(a) && live(a))
    const away = chefs.filter((a) => !state.members.some((m) => m.id === a.id)).length
    send.disabled = !draft.trim() || sending
    setText(note, sendNote(namedIn(draft, state.members), state.members, away))
    setText(left, draft.length > ROOM_MAX - 200 ? `${ROOM_MAX - draft.length} letters left` : '')
  }
  function paint(): void {
    if (!on) return
    setText(sub, state.error ?? `Head chefs here now: ${chefsHere()}. ${usedToday(state)}`)
    off.hidden = !state.off
    addAi.hidden = aboutAi.hidden = !ai
    const whom = ai ? 'an agent or an AI' : 'an agent'
    ta.placeholder = `Write to everyone. Type @ to name ${whom}…`
    ta.setAttribute('aria-label', `Message to everyone. Type @ to name ${whom}`)
    form.hidden = !!state.error || !!state.off
    const end = !first && atEnd() // before the pause takes room
    const asked = state.pause === 'asked'
    guard.cards(JSON.stringify([asked, state.asks.length && state.messages.at(-1)?.n, state.asks.map((a) => [a.post, a.ai])])) // a new message moves the buttons under a chef's question
    if (!asked && pause.contains(document.activeElement)) ta.focus()
    pause.hidden = !asked
    acts.querySelector('.main')!.setAttribute('aria-disabled', String(guard.resting()))
    drawMessages(end)
    for (const b of list.querySelectorAll('.c-ask .main')) b.setAttribute('aria-disabled', String(guard.resting()))
    drawForm()
    if (hits.length) suggest() // who is here may have changed
  }
  return {
    node,
    show(now) {
      if (on === now) return
      on = now
      first = true
      count = now ? FIRST : 0
      if (now) void load()
    },
    paint,
    stop() {
      guard.stop()
      count = 0
    }
  }
}

const lastPart = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).pop() ?? ''
