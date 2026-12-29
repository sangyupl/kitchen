import { registerView } from './map'
import { askContinue, getAgents, onAgentsChanged, openAgent } from './panels'
import { button, el as make, onShowRoom, place, setText } from './left-column'
import { chipEl, lookOf } from './face'
import { icon } from './icons'
import { bellEl, isChef, live, picture, timeEl, wordsEl } from './chat-parts'
import { roomAsks, roomPart, roomPaused, startRoom } from './room-view'
import { DRAFT, HELD, sessionGroups } from './sidebar-model'
import { projectName, shortModel } from './tree-model'
import { COMPANY, ROLE_NAME, companyOf, roleOf } from '../shared/kitchen'
import { CHAT_LINE, CHAT_MAX } from '../shared/user-text'
import type { Agent, ChatMessage, ChatRoom, ChatState, ChatWait } from '../shared/types'

const FIRST = 100 // messages shown when a conversation is opened
const MORE = 200
const PAIRS = 10 // conversations between agents shown before "Show all"
const OF_ONE = 3 // of these, at most so many of one chef with its helpers
const EVERYONE = 'everyone' // the first conversation, drawn by room-view.ts

// kept while another tab is shown
let state: ChatState = { rooms: [], reach: {}, messages: [] }
let chosen = EVERYONE
const drafts = new Map<string, string>()
const picks = new Map<string, string>() // two agents' conversation -> who of them the owner writes to
const places = new Map<string, { since?: string; top?: number }>() // where the owner was reading; no top = at the end
const whole = new Set<string>() // long messages opened in full
let count = FIRST
let allPairs = false
let draw: (() => void) | undefined // set while the tab is shown

let loading = false
let again = false
async function load(): Promise<void> {
  again = true
  if (loading) return
  loading = true
  while (again) {
    again = false
    const room = draw && chosen !== EVERYONE ? chosen : undefined
    try {
      const s = await window.wall.chatView(room, room ? count : 0, room && places.get(room)?.since)
      if (room !== (draw && chosen !== EVERYONE ? chosen : undefined)) again = true // another one was opened meanwhile
      else {
        state = s
        if (room && s.room && s.room !== room) follow(room, s.room)
        bell()
        draw?.()
      }
    } catch {
      // the next change asks again
    }
  }
  loading = false
}
/** The conversation goes on under another id: Kitchen has learned who a name is. */
function follow(old: string, now: string): void {
  chosen = now
  for (const m of [drafts, picks, places] as Map<string, unknown>[]) if (m.has(old)) (m.has(now) || m.set(now, m.get(old)), m.delete(old))
}

const tab = document.querySelector<HTMLElement>('#toolbar [data-view="chat"]')!
const NOT_SENT = 'A message was not sent'
const PAUSED = 'The agents ask whether to go on'
const ASKS = 'An agent wants to ask an AI'
const roomBell = (): string => (roomPaused() ? PAUSED : roomAsks() ? ASKS : '')
/** On the tab too: the pause, a loop, or a message that was not sent, must be seen from any screen. */
function bell(): void {
  const why = roomBell() || (state.rooms.some((r) => r.quick) ? 'Two agents keep writing to each other' : state.rooms.some((r) => r.unsent) ? NOT_SENT : '')
  const b = tab.querySelector<HTMLElement>('.c-bell')
  if (why === (b?.title ?? '')) return
  b?.remove()
  if (why) tab.append(bellEl(why))
}
/** After /clear a chef is not busy: it waits for the owner. */
const waitOf = (id: string): ChatWait | 'now' | 'fresh' | undefined => (state.reach[id] === 'busy' && getAgents().get(id)?.fresh ? 'fresh' : state.reach[id])
const WHY: Record<ChatWait | 'fresh', string> = {
  fresh: HELD,
  busy: 'It goes when this agent has finished what it does now.',
  question: 'It goes after you have answered this agent’s question.',
  helper: 'It goes when this agent’s helpers are done.',
  draft: DRAFT,
  start: 'It goes once you have sent something in its terminal yourself: Claude may be asking there how to go on.'
}
const WHEN: Record<ChatWait | 'now' | 'fresh', string> = { fresh: '', now: 'Answers now.', busy: 'When it finishes.', question: 'After your answer to its question.', helper: 'When its helpers are done.', draft: 'Waits.', start: 'Waits.' }

interface Item { id: string; title: string; face?: string; bell?: string }

registerView('chat', (host) => {
  let shown: string | undefined // the conversation whose messages are drawn
  let known = new Set<string>() // its messages, to tell new ones
  let sending = false

  const root = make('div', 'c-chat')
  const nav = make('nav', 'c-rooms')
  nav.setAttribute('aria-label', 'Conversations')
  const betweenH = make('h2', '', 'Between agents')
  const between = make('div')
  const none = make('p', 'c-quiet', 'None yet')
  const directH = make('h2', '', 'Direct messages')
  const direct = make('div')
  const more = button('btn plain c-all', '', () => {
    allPairs = !allPairs
    drawRooms()
  })
  const everyone = make('div')
  nav.append(everyone, directH, direct, betweenH, between, none, more)
  const conv = make('section', 'c-conv')
  const head = make('header', 'c-head')
  const warn = make('div', 'c-warn')
  warn.setAttribute('role', 'group')
  warn.setAttribute('aria-label', 'Long back-and-forth')
  const msgs = make('div', 'c-msgs')
  msgs.tabIndex = 0
  msgs.setAttribute('role', 'region') // not "log": that would read out every line of a long one
  const earlier = button('btn c-earlier', 'Show earlier messages', () => {
    const below = msgs.scrollHeight - msgs.scrollTop
    count = state.messages.length + MORE
    void load().then(() => {
      msgs.scrollTop = msgs.scrollHeight - below
      if (earlier.hidden) msgs.focus({ preventScroll: true })
    })
  })
  const list = make('div')
  const empty = make('p', 'c-quiet')
  msgs.append(earlier, empty, list)
  const fresh = button('btn c-fresh', 'New messages', () => {
    msgs.scrollTop = msgs.scrollHeight
    msgs.focus({ preventScroll: true })
  })
  fresh.hidden = true
  const say = make('p', 'sr')
  say.setAttribute('role', 'status')

  // ---- writing ----
  const form = make('form', 'c-write')
  const to = make('fieldset', 'c-to')
  const box = make('div', 'c-box')
  const ta = make('textarea', 'field')
  ta.rows = 1
  ta.maxLength = CHAT_MAX
  const send = make('button', 'btn main', 'Send')
  const copy = button('btn', 'Copy message', () => {
    // with the fixed first words: pasted in the other terminal it shows up here, with its answer
    navigator.clipboard.writeText(CHAT_LINE + ta.value.trim()).then(
      () => setText(failed, 'Copied, with a line that asks for a short answer. Paste it in its terminal.'),
      () => setText(failed, 'Could not copy it.')
    )
  })
  const here = button('btn', 'Continue here', () => {
    const a = target()
    if (a) askContinue(a.id)
  })
  box.append(ta, here, copy, send)
  const note = make('p', 'c-note')
  note.setAttribute('role', 'status')
  const failed = make('p', 'c-note')
  failed.setAttribute('role', 'status')
  const left = make('p', 'c-note') // not in the status line: it would be read out at every key
  const aim = make('p', 'c-note c-aim', 'For questions and short talk. Work you want tracked: Bulletin, New request.')
  form.append(to, box, note, aim, left, failed)
  conv.append(head, warn, msgs, fresh, form)
  const room = roomPart()
  root.append(nav, room.node, conv, say)
  host.append(root)

  const roomOf = (): ChatRoom | undefined => state.rooms.find((r) => r.id === chosen)
  const membersOf = (): string[] => roomOf()?.members.map((m) => m.id) ?? (chosen.startsWith('you+') ? [chosen.slice(4)] : [])
  const nameOf = (id: string): string => state.rooms.flatMap((r) => r.members).find((m) => m.id === id)?.name ?? getAgents().get(id)?.title ?? 'A session elsewhere'
  const chefs = (): Agent[] => membersOf().flatMap((id) => getAgents().get(id) ?? []).filter((a) => isChef(a) && live(a))
  /** The one chef this text goes to; in a conversation of two chefs the owner has to say which. */
  const target = (): Agent | undefined => {
    const c = chefs()
    return c.length === 1 ? c[0] : c.find((a) => a.id === picks.get(chosen))
  }

  const choose = (id: string): void => {
    if (id === chosen) return
    keep()
    chosen = id
    count = FIRST
    setText(failed, '')
    state = { ...state, messages: [] }
    paint()
    void load()
  }
  const atEnd = (): boolean => msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40
  const keep = (): void => {
    if (shown === chosen) places.set(chosen, atEnd() ? {} : { since: state.messages[0]?.id, top: msgs.scrollTop })
  }

  ta.oninput = () => {
    drafts.set(chosen, ta.value)
    setText(failed, '')
    drawForm()
  }
  ta.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
    e.preventDefault()
    form.requestSubmit()
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    const room = chosen
    const a = target()
    const text = ta.value.trim()
    if (!a || send.disabled || send.hidden) return
    sending = true
    drawForm()
    window.wall
      .chatSend(a.id, text)
      .catch(() => false)
      .then((ok) => {
        sending = false
        if (!ok) setText(failed, 'Could not send it. Your text is still here.')
        else {
          drafts.delete(room)
          places.delete('you+' + a.id) // to the end, where it stands now
          if (chosen === room) {
            choose('you+' + a.id) // the answer comes there, also when it was written beside two agents
            msgs.scrollTop = msgs.scrollHeight
            ta.focus()
          }
        }
        paint()
        void load()
      })
  }

  // ---- drawing ----
  const rows = new Map<string, HTMLButtonElement>()
  const all = make('span', 'face c-face')
  all.setAttribute('aria-hidden', 'true')
  all.append(icon('users'))
  const row = (x: Item): HTMLButtonElement => {
    const sig = JSON.stringify([x, x.face && lookOf(x.face), x.face && getAgents().get(x.face)?.model])
    let b = rows.get(x.id)
    if (!b) rows.set(x.id, (b = button('c-room', '', () => choose(x.id))))
    if (b.dataset.sig !== sig) {
      b.dataset.sig = sig
      b.replaceChildren(x.id === EVERYONE ? all : picture(x.face), make('span', 'nm', x.title), ...(x.bell ? [bellEl(x.bell)] : []))
    }
    if (x.id === chosen) b.setAttribute('aria-current', 'true')
    else b.removeAttribute('aria-current')
    return b
  }
  const drawRooms = (): void => {
    const pairs = state.rooms.filter((r) => r.members.length === 2).sort((a, b) => b.last - a.last)
    const running = sessionGroups([...getAgents().values()]).flatMap((g) => g.agents[0]).filter(isChef)
    const past = state.rooms.filter((r) => r.members.length === 1 && !running.some((a) => a.id === r.members[0].id)).sort((a, b) => b.last - a.last)
    const unsent = (id: string): string | undefined => (state.rooms.find((r) => r.id === id)?.unsent ? NOT_SENT : undefined)
    const focus = document.activeElement as HTMLElement | null
    const seen = new Map<string, number>()
    const few = pairs.filter((r) => {
      if (r.id === chosen || r.quick) return true
      const chef = r.members.map((m) => getAgents().get(m.id)?.parentId ?? (/^(h:|.*\/agent-)/.test(m.id) ? r.members.find((x) => x !== m)!.id : undefined)).find((x) => x)
      if (chef) seen.set(chef, (seen.get(chef) ?? 0) + 1)
      return !chef || seen.get(chef)! <= OF_ONE
    }).filter((r, i) => i < PAIRS || r.id === chosen || r.quick)
    place(everyone, [row({ id: EVERYONE, title: 'Everyone', bell: roomBell() || undefined })])
    more.hidden = few.length === pairs.length
    setText(more, allPairs ? 'Show fewer' : `Show all ${pairs.length}`)
    more.setAttribute('aria-expanded', String(allPairs))
    place(between, (allPairs ? pairs : few).map((r) => row({ id: r.id, title: r.members.map((m) => m.name).join(' and '), face: r.members[0].id, bell: r.quick && 'Long back-and-forth' })))
    place(direct, [...running.map((a) => row({ id: 'you+' + a.id, title: a.title, face: a.id, bell: unsent('you+' + a.id) })), ...past.map((r) => row({ id: r.id, title: r.members[0].name, face: r.members[0].id, bell: unsent(r.id) }))])
    if (focus?.isConnected && nav.contains(focus)) focus.focus({ preventScroll: true }) // moving a row drops it
    none.hidden = !!pairs.length
    directH.hidden = !direct.children.length
    for (const [id, b] of rows) if (!b.isConnected) rows.delete(id)
  }

  const drawn = new Map<string, HTMLElement>()
  /** Everything an agent wrote is set as text, never as markup. */
  const message = (m: ChatMessage): HTMLElement => {
    const a = m.from === undefined ? undefined : getAgents().get(m.from)
    const own = m.from === undefined
    const reply = !own && membersOf().length === 1
    const wait = own ? (waitOf(membersOf()[0]) ?? '') : ''
    const name = own ? 'You' : nameOf(m.from!)
    const sig = JSON.stringify([m.state, m.text.length, name, a?.model, a && lookOf(a.id), m.state === 'waiting' || m.state === 'working' ? wait : '', whole.has(m.id)])
    let e = drawn.get(m.id)
    if (e?.dataset.sig === sig) return e
    const focused = e?.contains(document.activeElement)
    if (!e) drawn.set(m.id, (e = make('article', 'c-msg')))
    e.dataset.sig = sig
    e.classList.toggle('own', own)
    const by = make('div', 'by')
    by.append(make('strong', '', name))
    if (!own) by.append(chipEl(a ?? ({ kind: 'outside' } as Agent)), make('span', '', COMPANY[a ? companyOf(a) : 'claude'].name))
    by.append(timeEl(m.at))
    if (!own && !reply) by.append(make('span', m.state === 'refused' || m.state === 'failed' ? 'bad' : '', { sent: 'Sent', unread: 'Sent, not read yet', refused: 'Refused', failed: 'Not sent' }[m.state as string] ?? 'Delivered'))
    e.replaceChildren(
      picture(m.from),
      by,
      ...wordsEl(m.text, whole.has(m.id), () => {
        if (!whole.delete(m.id)) whole.add(m.id)
        message(m).querySelector<HTMLElement>('.c-more')?.focus({ preventScroll: true })
      })
    )
    const under =
      m.state === 'refused' ? 'The other session did not take it.'
      : !own ? ''
      : m.state === 'waiting' ? `Not sent yet. ${wait && wait !== 'now' ? WHY[wait] : ''}`
      : m.state === 'sent' ? 'Typed, not confirmed yet'
      : m.state === 'failed' ? 'Not sent: the agent ended or started a new conversation, or Kitchen was closed.'
      : m.state === 'working' ? (wait === 'question' ? 'Delivered. It asks you something: open it to answer.' : 'Delivered. Working on an answer…')
      : m.state === 'stopped' ? 'Delivered, but stopped before the answer was finished'
      : m.state === 'error' ? 'Delivered, but it failed. Open the agent to see why.'
      : m.state === 'silent' ? 'Delivered. It finished without an answer.'
      : 'Delivered'
    if (under) {
      const line = make('p', 'under', under)
      if (m.state === 'waiting' || m.state === 'failed') line.append(' ', button('btn', 'Take back', () => void takeBack(m.id)))
      e.append(line)
    }
    if (focused && !e.contains(document.activeElement)) (e.querySelector<HTMLElement>('button') ?? msgs).focus({ preventScroll: true })
    return e
  }
  const takeBack = async (id: string): Promise<void> => {
    const room = chosen
    const text = await window.wall.chatTake(id).catch(() => undefined)
    if (text === undefined) setText(failed, 'Too late, it is already typed.')
    else {
      const now = drafts.get(room)?.trim()
      drafts.set(room, now ? `${text}\n${now}` : text) // back in the box, before anything written since
      if (room === chosen) (drawForm(), ta.focus())
    }
    void load()
  }

  const drawMessages = (): void => {
    const here = chosen === shown
    const end = here && atEnd()
    const old = known
    const all = state.messages
    if (!here) drawn.clear()
    known = new Set(all.map((m) => m.id))
    for (const id of drawn.keys()) if (!known.has(id)) drawn.delete(id)
    place(list, all.map(message))
    earlier.hidden = (roomOf()?.total ?? 0) <= all.length
    const only = membersOf()
    empty.hidden = !!roomOf()
    if (!empty.hidden) setText(empty, `No messages with ${nameOf(only[0])} yet. A message uses one of its turns.`)
    const news = here ? all.filter((m) => !old.has(m.id) && m.at >= (all.findLast((x) => old.has(x.id))?.at ?? Infinity)) : []
    if (!here && (all.length || !roomOf())) {
      shown = chosen
      const at = places.get(chosen)
      msgs.scrollTop = at?.top ?? msgs.scrollHeight
      fresh.hidden = true
    } else if (end) msgs.scrollTop = msgs.scrollHeight
    else if (news.length) fresh.hidden = false
    const from = news.findLast((m) => m.from !== undefined)
    if (from) say.textContent = `New message from ${nameOf(from.from!)}`
    if (here && all[0]) places.set(chosen, { ...places.get(chosen), since: all[0].id }) // what is being read does not slide away
  }
  msgs.onscroll = () => atEnd() && (fresh.hidden = true)

  const drawHead = (): void => {
    const ids = membersOf()
    const a = getAgents().get(ids[0])
    const title = ids.map(nameOf).join(' and ')
    const sub = ids.length === 2 ? 'You read along. What you write below goes to one of them.'
      : a ? [ROLE_NAME[roleOf(a, !a.parentId)], shortModel(a.model), projectName(a.tab)].filter(Boolean).join(', ') : ''
    const quick = roomOf()?.quick
    const sig = JSON.stringify([ids, title, sub, a && lookOf(a.id), a?.model])
    if (head.dataset.sig !== sig) {
      head.dataset.sig = sig
      const words = make('div')
      words.append(make('h2', '', title), make('p', '', sub))
      head.replaceChildren(...(ids.length === 1 ? [picture(ids[0], 48)] : []), words)
      conv.setAttribute('aria-label', title)
      msgs.setAttribute('aria-label', `Messages: ${title}`)
      ta.setAttribute('aria-label', ids.length === 2 ? 'Message to one of them' : `Message to ${title}`)
      ta.placeholder = ids.length === 2 ? 'Write to one of them…' : 'Write a message…'
    }
    warn.hidden = !quick
    const w = JSON.stringify([ids, title, quick])
    if (!quick || warn.dataset.sig === w) return
    const had = warn.contains(document.activeElement) ? [...warn.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement) : -1
    warn.dataset.sig = w
    const acts = make('div', 'acts')
    acts.append(...ids.filter((id) => getAgents().has(id)).map((id) => button('btn', `Open ${nameOf(id)}`, () => openAgent(id))))
    warn.replaceChildren(
      make('strong', '', `${quick.messages} messages in ${quick.time} between ${title}`),
      make('p', '', 'Each one uses your plan’s limits. To stop them, open one and press Interrupt, or Esc in its own terminal. Then tell it not to answer the other.'),
      acts
    )
    if (had >= 0) warn.querySelectorAll('button')[had]?.focus()
  }

  const drawForm = (): void => {
    const c = chefs()
    const a = target()
    const two = c.length > 1
    to.hidden = !two
    const sig = JSON.stringify([chosen, c.map((x) => [x.id, x.title])])
    if (to.dataset.sig !== sig) {
      to.dataset.sig = sig
      to.replaceChildren(
        make('legend', 'sr', 'Who gets it'),
        ...c.map((x) => {
          const l = make('label')
          const r = make('input')
          r.type = 'radio'
          r.name = 'c-to'
          r.checked = picks.get(chosen) === x.id
          r.onchange = () => (picks.set(chosen, x.id), drawForm())
          l.append(r, make('span', '', `To ${nameOf(x.id)}`))
          return l
        })
      )
    }
    const text = drafts.get(chosen) ?? ''
    if (ta.value !== text) ta.value = text
    const reach = a && waitOf(a.id)
    const away = a?.kind === 'outside'
    const typing = !!text.trim()
    here.hidden = copy.hidden = !away
    copy.disabled = !typing
    send.hidden = away
    send.disabled = !typing || !reach || sending
    const [lead, rest] =
      !c.length ? ['Not reached.', membersOf().length === 2 ? 'No head chef in this conversation can take a message now.' : 'This agent has ended.']
      : !a ? ['', 'Pick who gets it. The other one does not see it.']
      : away ? ['Not reached from here.', 'This session was not started in Kitchen. Continue it here, or copy the message into its terminal.']
      : !reach ? ['Not reached yet.', 'Send its first message in its terminal.']
      : [WHEN[reach], reach === 'now' ? 'It uses one of its turns.' : reach === 'draft' || reach === 'start' || reach === 'fresh' ? WHY[reach] : 'You can take it back until then.']
    aim.hidden = !reach || away || membersOf().length !== 1
    const beside = a && reach && membersOf().length === 2 ? ` It goes on in your own messages with ${nameOf(a.id)}.` : ''
    setText(left, text.length > CHAT_MAX - 200 ? `${CHAT_MAX - text.length} letters left` : '')
    if (note.textContent !== [lead, rest + beside].filter(Boolean).join(' ')) note.replaceChildren(...(lead ? [make('b', '', lead), ' '] : []), rest + beside)
  }

  function paint(): void {
    const inRoom = chosen === EVERYONE
    room.node.hidden = !inRoom
    conv.hidden = inRoom
    room.show(inRoom)
    drawRooms()
    if (inRoom) {
      shown = undefined // coming back, the owner stands where they were reading
      return room.paint()
    }
    drawHead()
    drawMessages()
    drawForm()
  }
  draw = paint
  paint()
  void load()
  const off = onAgentsChanged(paint)
  return () => {
    keep()
    off()
    room.stop()
    draw = undefined
  }
})

window.wall.onChat(() => void load())
startRoom(() => {
  bell()
  draw?.()
})
onShowRoom(() => {
  if (draw) document.querySelector<HTMLElement>('.c-rooms .c-room')?.click()
  else {
    chosen = EVERYONE
    tab.click()
  }
})
void load()
