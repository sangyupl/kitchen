import { registerView } from './map'
import { getAgents, onAgentsChanged, openAgent, showBoard, summaryOf } from './panels'
import { button, el as make, onLeftData, onShowNote, place, setText, showNotes, shownNeeds } from './left-column'
import { approveGuard } from './approve-guard'
import { COOK_SENDS, cookOn, turnOnCook } from './settings'
import { AREAS, backLine, below, boardNotes, closeAll, closedLine, movedNotes, problemLine, requestLine, type Group, type Note } from './bulletin-model'
import { requestBox } from './bulletin-request'
import { ART } from './kitchen-model'
import { faceEl, lookOf, portrait } from './face'
import { icon } from './icons'
import { projectName } from './tree-model'
import type { Need } from './sidebar-model'
import type { Agent, BulletinHelp, BulletinIssue, BulletinList } from '../shared/types'

const COOK = 15 // the Bulletin cook's face
const HELPERS = [12, 5] // the two helpers' faces
const A_DAY = 6 // helpers; main holds to it
const UNFOUND = 'A session Kitchen has not found'
const sheet = new Image()
sheet.src = new URL('./assets/kitchen.png', import.meta.url).href

// kept while another tab is shown
let list: BulletinList | undefined
let closed: BulletinIssue[] = []
let tab: 'open' | 'closed' = 'open'
let project = ''
let query = ''
let helped: Map<number, BulletinHelp['at']> | undefined // where each helper was
let told: { closed: number; left: Set<string> } | undefined // what of the cook's work has been announced
const CARD = 'bulletin-cook-card' // set = the owner put the turn-on card away

/** Rebuild `e` only when what it shows changed. */
const fill = (e: HTMLElement, sig: unknown, build: () => (Node | string)[]): void => {
  const s = JSON.stringify(sig)
  if (e.dataset.sig === s) return
  e.dataset.sig = s
  e.replaceChildren(...build())
}
/** Draw without losing the focused control inside `region`; `lost` says where to go when it is gone. */
function keepFocus(region: HTMLElement, draw: () => void, lost: () => HTMLElement | null | undefined): void {
  const was = document.activeElement as HTMLElement | null
  if (!was || !region.contains(was)) return draw()
  const key = was.dataset.k
  draw()
  if (was.isConnected && region.contains(was) && !was.closest('[hidden]')) {
    if (document.activeElement !== was) was.focus({ preventScroll: true })
    return
  }
  const again = key ? region.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`) : null
  ;(again?.checkVisibility() ? again : lost())?.focus({ preventScroll: true }) // one in the closed More menu cannot take focus
}

const when = (t: number): string => {
  const d = new Date(t)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
const first = (i: BulletinIssue): string => i.messages[0]?.text ?? ''
const cut = (t: string, n: number): string => (t.length > n ? t.slice(0, n).trimEnd() + '…' : t)
const asks = (n: Need): string => (n.waiting ? (n.question ?? 'Waiting for your answer') : `“${n.approval!.task}” is ready for your approval.`)
const chefOf = (n: Note): Agent | undefined => n.need?.agent ?? getAgents().get(n.issue?.agent ?? n.request?.agent ?? '')
const requestOf = (n: Note): string => n.request?.text ?? (n.issue ? first(n.issue) : asks(n.need!))
const stateOf = (g: Group): string => AREAS.find((a) => a.group === g)?.state ?? 'Closed'
const pinOf = (g: Group): string => (g === 'needs' ? 'gold' : g === 'problem' ? 'red' : 'quiet')

/** The cook's sentence on a note that is the owner's to look at; '' = none. */
const saidOf = (n: Note): string => (n.group === 'stopped' || n.group === 'problem' || (n.issue?.back && !n.need && n.group !== 'checking') ? (n.issue?.verdict?.why ?? '') : '')

/** A helper that had to do with this problem. */
const helpOf = (n: Note): BulletinHelp | undefined => (n.issue?.help && n.issue.help.at !== 'none' && !n.need && (n.group === 'problem' || n.group === 'needs') ? n.issue.help : undefined)

/** The one line under the request on a note; '' = none. */
function lineOf(n: Note): string {
  if (n.request) return requestLine(n.request, chefOf(n))
  if (n.group === 'needs' && n.need) return n.issue ? asks(n.need) : ''
  if (helpOf(n) || (n.group === 'problem' && !n.issue!.back)) return problemLine(n.issue!)
  if (n.issue?.back && n.group !== 'checking') return backLine(n.issue)
  if (n.group === 'stopped') return n.issue!.ended && !saidOf(n).startsWith('Session ended') ? 'Session ended' : ''
  if (n.group === 'checking') return n.issue!.checking === 'now' ? 'Checking now' : 'Check starts soon'
  const chef = chefOf(n)
  return chef ? summaryOf(chef).now : ''
}

// the sidebar's Needs you counts what waits here too, whatever screen is shown
let viewing: ((key: string) => void) | undefined // opens a note while this screen is shown
let wanted = '' // the note to open once it is
const tell = (): void =>
  void window.wall.bulletinList().then(
    (l) => viewing || showNotes(l.issues), // while shown it loads the list itself
    () => {}
  )
window.wall.onBulletin(() => viewing || tell())
tell()
onShowNote((key) => {
  if (viewing) return viewing(key)
  wanted = key
  document.querySelector<HTMLElement>('#toolbar [data-view="bulletin"]')?.click()
})

registerView('bulletin', (host) => {
  let live = true
  let drawn: Map<string, Group> | null = null // where each note was at the last draw; null = nothing to compare with
  const closedByYou = new Set<string>() // closed here and not yet drawn: the cook carries these away
  let notes: Note[] = []
  let every: Note[] = [] // the same, whatever the project filter says

  // ---- the board ----
  const stage = make('div', 'bu-stage')
  const cork = make('div', 'bu-cork')
  const areas = make('div', 'bu-areas')
  const empty = make('div', 'paper bu-empty')
  const pin = make('span', 'bu-pin')
  pin.setAttribute('aria-hidden', 'true')
  empty.append(pin, make('p', '', 'New requests you give a head chef appear here, typed in its terminal or written with New request. Saved in full on this computer.'))
  const card = make('div', 'paper bu-turn')
  const cardFailed = make('p', 'bu-failed')
  cardFailed.setAttribute('role', 'alert')
  const turnOn = button('btn dark', 'Turn on the Bulletin cook', () => {
    cardFailed.textContent = ''
    turnOnCook().then(
      () => {
        if (!live) return
        cookSaid.textContent = 'The Bulletin cook is on.'
        tabButtons[0].focus({ preventScroll: true })
      },
      () => (cardFailed.textContent = 'Could not turn it on. Try again.')
    )
  }, 'turnon')
  const putAway = button('btn plain', 'Don’t show this again', () => {
    localStorage.setItem(CARD, 'away')
    cookSaid.textContent = 'Put away. You can turn the Bulletin cook on in Settings.'
    draw()
    tabButtons[0].focus({ preventScroll: true })
  }, 'putaway')
  card.append(make('p', '', `The Bulletin cook is off. ${COOK_SENDS}`), turnOn, putAway, cardFailed)
  cork.append(card, areas, empty)
  const lip = make('div', 'bu-lip') // what has scrolled up goes under this
  lip.setAttribute('aria-hidden', 'true')
  const further = make('div', 'bu-further') // areas whose sign is below the board's edge
  const lane = make('div', 'bu-lane')
  const guy = make('div', 'bu-guy')
  const canvas = make('canvas', '')
  canvas.setAttribute('aria-hidden', 'true')
  const tag = make('div', 'bu-tag')
  const doing = make('span', '')
  const today = button('bu-today', '', () => {
    project = query = search.value = '' // the count is for all projects and any words
    clearTimeout(timer)
    delete said.dataset.note
    tabButtons[1].click()
    tabButtons[1].focus()
  }, 'today')
  tag.append(make('strong', '', 'Bulletin cook'), doing, today)
  const cookSaid = make('p', 'sr') // once for each thing the cook did, never while it is checking
  cookSaid.setAttribute('role', 'status')
  guy.append(canvas, tag)
  const crew = make('div', 'bu-helpers')
  const helpers = HELPERS.map((face) => {
    const box = make('div', 'bu-guy')
    const picture = make('canvas', '')
    picture.setAttribute('aria-hidden', 'true')
    const words = make('div', 'bu-tag')
    const at = make('span', '')
    const count = make('span', '')
    words.append(make('strong', '', 'Helper'), at, count)
    box.append(picture, words)
    box.hidden = true
    crew.append(box)
    return { face, box, picture, at, count }
  })
  lane.append(guy, crew)
  stage.append(cork, lip, further, lane)

  const guard = approveGuard(() => {}) // what hangs above Close all moves it, maybe under a click meant for a note
  const all = button('bu-all', 'Close all', (e) => {
    if (!guard.blocks(e)) void closeThem()
  }, 'closeall')
  all.hidden = true
  const allSaid = make('p', 'sr')
  allSaid.setAttribute('role', 'status')
  let closing = false
  /** The single Close, once for each note: the cook carries one away, and each can be reopened. No question first. */
  const closeThem = async (): Promise<void> => {
    if (closing) return
    closing = true
    allSaid.textContent = ''
    const mine = closeAll(notes)
    for (const n of mine) closedByYou.add(n.key)
    let ok = 0
    let failed = false
    try {
      ok = await window.wall.bulletinCloseAll(mine.map((n) => n.issue!.id))
    } catch {
      failed = true
    }
    await load()
    for (const n of mine) closedByYou.delete(n.key)
    closing = false
    if (!live || (!ok && !failed)) return // all had moved on: nothing to say
    // a failure is shown; success is seen on the board, and only said
    allSaid.className = failed ? 'bu-allsaid' : 'sr'
    allSaid.textContent = failed ? 'Could not close them all. Try again.' : `Closed ${ok} ${ok === 1 ? 'note' : 'notes'}. They are under Closed.`
    ;(all.hidden ? tabButtons[0] : all).focus({ preventScroll: true })
  }
  const sections = AREAS.map(({ group, sign }) => {
    const box = make('section', `bu-area is-${group}`)
    box.setAttribute('aria-label', sign)
    const h = make('h2', '')
    const num = make('span', 'num')
    const under = make('span', 'below')
    if (group === 'needs') h.append(icon('bell'))
    h.append(make('span', 'name', sign), ' ', num, ' ', under) // spaces: the lines may break there
    const ul = make('ul', '')
    const first = make('ul', '') // For you to check only: the cook's notes, above Close all
    box.append(h, ...(group === 'stopped' ? [first, all, allSaid] : []), ul)
    areas.append(box)
    return { group, sign, box, h, num, under, ul, first }
  })
  const rows = new Map<string, HTMLLIElement>()

  // ---- the closed list ----
  const page = make('div', 'bu-page')
  const inner = make('div', 'bu-inner')
  const search = make('input', 'field')
  search.type = 'search'
  search.maxLength = 200
  search.value = query
  search.placeholder = 'Search closed issues…'
  search.setAttribute('aria-label', 'Search closed issues')
  const said = make('p', 'bu-said')
  said.setAttribute('role', 'status')
  const found = make('ul', '')
  inner.append(search, said, found)
  page.append(inner)
  const closedRows = new Map<string, HTMLLIElement>()

  const off = make('div', 'b-none')
  off.append(make('h2', '', 'The Bulletin is unavailable'), make('p', '', 'Kitchen could not open its saved list of requests. Restart Kitchen to try again.'))
  stage.hidden = page.hidden = off.hidden = true
  host.append(stage, page, off, cookSaid)

  // ---- top bar ----
  const tools = make('div', 'bu-tools')
  const picker = make('select', 'field')
  picker.setAttribute('aria-label', 'Project shown on the Bulletin')
  picker.onchange = () => {
    project = picker.value
    draw()
  }
  const seg = make('div', 'seg')
  seg.setAttribute('role', 'group')
  seg.setAttribute('aria-label', 'Issues shown')
  const tabButtons = (['open', 'closed'] as const).map((t) =>
    button('', t === 'open' ? 'Open' : 'Closed', () => {
      if (tab === t) return
      tab = t
      stopCarry()
      drawn = null
      said.textContent = allSaid.textContent = ''
      delete said.dataset.note
      draw()
      if (t === 'closed') void load()
    })
  )
  seg.append(...tabButtons)
  const newOne = button('btn main', '', () => box.open(), 'new')
  newOne.append(icon('plus'), 'New request')
  tools.append(newOne, picker, seg)
  document.getElementById('tools')!.append(tools)

  // ---- the cook ----
  let px = 3 // css px per art pixel: the same whole number of screen pixels as the crew
  const paint = (frame: number | null): void => {
    draw1(canvas, COOK, 'beret', frame)
    for (const h of helpers) draw1(h.picture, h.face, 'none', null)
  }
  const draw1 = (canvas: HTMLCanvasElement, face: number, hat: 'beret' | 'none', frame: number | null): void => {
    const dpr = devicePixelRatio
    const z = Math.round(px * dpr), W = 40, H = 52, feet = 47
    canvas.width = W * z
    canvas.height = H * z
    canvas.style.width = `${W * px}px`
    canvas.style.height = `${H * px}px`
    if (!sheet.complete || !sheet.naturalWidth) return
    const g = canvas.getContext('2d')!
    g.imageSmoothingEnabled = false
    const skin = ART.face_skin[face]
    const put = (name: string, dy = 0): void => {
      const b = ART.sprites[name]
      g.drawImage(sheet, b.x, b.y, b.w, b.h, (20 - b.ox) * z, (feet + dy - b.oy) * z, b.w * z, b.h * z)
    }
    const bob = frame === null ? 0 : ART.room.stepBob[frame]
    put('shadow')
    put(`cook/claude/${hat}/${face}/open`, bob)
    // standing the Bulletin cook holds his clipboard
    put(frame === null && hat === 'beret' ? `stand/call/claude/${skin}/2` : `walk/claude/${skin}/${frame ?? 0}`, bob)
  }
  sheet.addEventListener('load', () => paint(null), { once: true })

  // One grid: frame, cork, pins, paper and cook are all whole art pixels, and so is the board's size.
  const fit = (): void => {
    const dpr = devicePixelRatio
    px = Math.round((innerWidth < 1200 || innerHeight < 780 ? 2 : 3) * dpr) / dpr
    const rest = (n: number): number => n - Math.floor(n / px) * px
    for (const e of [stage, dialog, box.dialog]) e.style.setProperty('--px', `${px}px`)
    stage.style.right = `${8 + rest(host.clientWidth - 16)}px`
    stage.style.bottom = `${14 + rest(host.clientHeight - 20)}px`
    paint(null)
  }
  const countBelow = (): void => {
    const edge = cork.getBoundingClientRect().bottom
    const later: string[] = []
    for (const s of sections) {
      const lis = [...s.box.querySelectorAll('li')]
      const n = below(lis.map((li) => li.getBoundingClientRect().bottom), edge)
      setText(s.under, n ? `${n} below` : '')
      if (lis.length && s.box.getBoundingClientRect().top > edge - 20) later.push(`${s.sign} (${lis.length})`)
    }
    setText(further, later.length ? `Further down: ${later.join(', ')}` : '')
    stage.classList.toggle('cut', cork.scrollHeight - cork.scrollTop - cork.clientHeight > 4)
    stage.classList.toggle('scrolled', cork.scrollTop > 0)
    lip.style.height = `${Math.max(...sections.map((s) => s.h.offsetHeight))}px`
  }
  cork.onscroll = countBelow

  // About two seconds: walk to the note, lift it, carry it along the bottom, pin it, walk home.
  let carry: { key: string; to: Group; stop: () => void } | undefined
  const stopCarry = (): void => carry?.stop()
  const carryNote = (key: string, to: Group, was: DOMRect, ghost: HTMLElement): void => {
    const at = stage.getBoundingClientRect()
    const base = { x: at.x + stage.clientLeft, y: at.y + stage.clientTop }
    const view = cork.getBoundingClientRect()
    const home = canvas.getBoundingClientRect()
    const el = rows.get(key)?.firstElementChild as HTMLElement | undefined
    const spot = (b: DOMRect): { x: number; y: number } => ({ x: b.x - base.x, y: Math.max(view.y, Math.min(b.y, view.bottom - 60)) - base.y }) // a note scrolled away starts at the edge
    const from = spot(was)
    const end = el ? spot(el.getBoundingClientRect()) : null
    const w = was.width, h = was.height
    const k = Math.min(0.5, 110 / h) // held above the head, smaller
    const max = (helpers.some((x) => !x.box.hidden) ? crew.offsetLeft - 8 : lane.clientWidth) - home.width // never through a helper
    const under = (p: { x: number }): number => Math.max(0, Math.min(base.x + p.x + w / 2 - home.width / 2 - home.x, max))
    const x1 = under(from), x2 = end ? under(end) : 0
    const held = (x: number): { x: number; y: number } => ({ x: home.x - base.x + x + home.width / 2 - (w * k) / 2, y: home.y - base.y - h * k + 3 * px })
    ghost.classList.add('flying')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.inert = true
    delete ghost.dataset.k
    ghost.style.cssText = `width:${w}px;height:${h}px`
    stage.append(ghost)
    if (el) el.style.opacity = '0'
    const t = (p: { x: number; y: number }, s = 1, o = 1): Keyframe => ({ transform: `translate(${p.x}px, ${p.y}px) scale(${s})`, opacity: o })
    const opts: KeyframeAnimationOptions = { duration: 2200, fill: 'both' }
    const ease = 'ease-in-out'
    const walk = canvas.animate(
      ([[0, 0], [0.24, x1], [0.36, x1], [0.72, x2], [0.84, x2], [1, 0]] as const).map(([offset, x]) => ({ offset, translate: `${x}px 0`, easing: ease })),
      opts
    )
    const gone = t(held(0), k * 0.4, 0)
    const move = ghost.animate(
      [
        { offset: 0, ...t(from), easing: ease },
        { offset: 0.24, ...t(from), easing: ease },
        { offset: 0.36, ...t(held(x1), k), easing: ease },
        { offset: 0.72, ...t(held(x2), k), easing: ease },
        ...(end ? [{ offset: 0.86, ...t(end) }, { offset: 1, ...t(end) }] : [{ offset: 0.86, ...gone }, { offset: 1, ...gone }])
      ],
      opts
    )
    lane.classList.add('carrying')
    const step = setInterval(() => {
      const at = Math.max(0, Number(walk.currentTime)) // on a slow page it starts just below 0
      const p = at / 2200
      const going = p < 0.24 || (p > 0.36 && p < 0.72) || p > 0.84
      paint(going ? Math.floor(at / 90) % 8 : null)
    }, 45)
    const stop = (): void => {
      if (carry?.stop !== stop) return
      carry = undefined
      clearInterval(step)
      walk.cancel()
      move.cancel()
      ghost.remove()
      lane.classList.remove('carrying')
      const now = rows.get(key)?.firstElementChild as HTMLElement | undefined
      if (now) now.style.opacity = ''
      paint(null)
    }
    carry = { key, to, stop }
    move.onfinish = stop
  }

  // ---- notes ----
  const cooksOf = (chef: Agent): Agent[] => [...getAgents().values()].filter((a) => a.parentId === chef.id && a.status !== 'done' && a.status !== 'failed')

  const fillNote = (b: HTMLElement, n: Note, line: string, cooks: Agent[]): void => {
    const chef = chefOf(n)
    const word = saidOf(n)
    const help = helpOf(n)
    b.className = `paper bu-note is-${n.group}`
    fill(b, [n.group, n.project, requestOf(n), line, word, help?.cause, help?.face, chef?.title, chef && lookOf(chef.id), n.issue?.ended, cooks.map((c) => [c.title, lookOf(c.id)])], () => {
      const p = make('span', `bu-pin ${pinOf(n.group)}`)
      p.setAttribute('aria-hidden', 'true')
      const top = make('span', 'n-top')
      top.append(make('span', `bu-state ${n.group}`, stateOf(n.group)), make('span', 'proj', projectName(n.project)))
      const by = make('span', 'n-by')
      if (chef) by.append(faceEl(chef, 24), make('span', 'nm', chef.title))
      else by.append(make('span', 'nm none', n.request ? 'No chef yet' : !n.issue ? UNFOUND : n.issue.ended ? '' : 'No agent right now'))
      const team = make('span', 'team')
      team.append(
        ...cooks.flatMap((c) => [faceEl(c, 24), make('span', 'sr', c.title)])
      )
      if (help) team.append(portrait(HELPERS[help.face], 'claude', 24), make('span', 'sr', 'Helper'))
      by.append(team)
      const req = make('span', 'n-req', requestOf(n))
      req.dir = 'auto'
      return [p, top, req, ...(line ? [make('span', 'n-line', line)] : []), ...(word ? [make('span', 'n-said', word)] : []), ...(help?.cause ? [make('span', 'n-said cut', `Cause: ${help.cause}`)] : []), by]
    })
  }

  const drawBoard = (): void => {
    every = boardNotes(list!.issues, shownNeeds(), list!.requests)
    notes = every.filter((n) => !project || n.group === 'needs' || n.project === project)
    // measured before anything moves: the first note that changed area is carried
    const move = drawn && !carry && !matchMedia('(prefers-reduced-motion: reduce)').matches ? movedNotes(drawn, notes, closedByYou)[0] : undefined
    const old = move && (rows.get(move.key)?.firstElementChild as HTMLElement | null | undefined)
    const was = old?.getBoundingClientRect()
    const ghost = old?.cloneNode(true) as HTMLElement | undefined

    areas.hidden = !every.length
    empty.hidden = !!every.length
    const crewed = new Set<string>() // a chef's cooks show on its first note only
    const told = new Set<string>() // and what it is doing now on its newest Working note only
    const lis = notes.map((n) => {
      let li = rows.get(n.key)
      if (!li) {
        li = make('li', '')
        const b = button('', '', () => openNote(n.key), n.key)
        b.setAttribute('aria-haspopup', 'dialog')
        li.append(b)
        rows.set(n.key, li)
      }
      const chef = n.group === 'stopped' || n.group === 'checking' || n.request ? undefined : chefOf(n)
      const cooks = chef && !crewed.has(chef.id) ? (crewed.add(chef.id), cooksOf(chef).slice(0, 3)) : []
      const busy = n.group === 'working' && chef
      const line = busy && told.has(busy.id) && !n.issue!.back ? '' : lineOf(n)
      if (busy) told.add(busy.id)
      fillNote(li.firstElementChild as HTMLElement, n, line, cooks)
      return li
    })
    card.hidden = cookOn() !== false || !!localStorage.getItem(CARD)
    for (const s of sections) {
      const mine = lis.filter((_, i) => notes[i].group === s.group)
      if (s.group === 'checking' || s.group === 'waiting') s.box.hidden = !mine.length
      setText(s.num, String(mine.length))
      const said = s.group === 'stopped' ? notes.filter((n) => n.group === 'stopped' && n.issue!.verdict).length : 0
      place(s.first, mine.slice(0, said)) // they come first in `notes`
      place(s.ul, mine.slice(said))
    }
    const many = closeAll(notes).length
    // a failure said under the button goes with it, or with the last note it was about
    if (allSaid.className === 'bu-allsaid' && ((!all.hidden && !many) || !notes.some((n) => n.group === 'stopped'))) allSaid.textContent = ''
    all.hidden = !many
    guard.cards(JSON.stringify([card.hidden, !many, notes.flatMap((n) => (n.group === 'stopped' && n.issue!.verdict ? [[n.key, n.issue!.verdict.why]] : []))]))
    if (many) setText(all, `Close all ${many}`)
    const working = list!.helpers?.working ?? []
    for (const [no, h] of helpers.entries()) {
      const w = working.find((x) => x.face === no)
      h.box.hidden = !w
      setText(h.at, w ? (w.command ? `Looking into “${cut(w.command, 24)}”` : 'Looking into a crash') : '')
      setText(h.count, w && working[0] === w ? `Helpers today: ${list!.helpers!.today} of ${A_DAY}` : '')
    }
    stage.classList.toggle('helped', working.length > 0)
    const now = every.find((n) => n.group === 'checking' && n.issue!.checking === 'now')
    setText(doing, !cookOn() ? '' : now ? `Checking “${cut(requestOf(now), 28)}”` : every.some((n) => n.group === 'checking') ? 'Check starts soon' : 'Waiting for a chef to stop')
    const closedToday = list!.cook?.closed ?? 0
    today.hidden = !cookOn() && !closedToday
    setText(today, `Closed by the cook today: ${closedToday}`)
    const keys = new Set(notes.map((n) => n.key))
    for (const key of rows.keys()) if (!keys.has(key)) rows.delete(key)
    drawn = new Map(notes.map((n) => [n.key, n.group]))
    for (const key of closedByYou) if (!keys.has(key)) closedByYou.delete(key)
    countBelow()
    if (carry) {
      // it changed again while in the air: it is where the data says, at once
      const at = drawn.get(carry.key)
      const el = rows.get(carry.key)?.firstElementChild as HTMLElement | undefined
      if (at === carry.to && el) el.style.opacity = '0'
      else if (at || carry.to !== 'closed') stopCarry()
    } else if (move && was && ghost) carryNote(move.key, move.to, was, ghost)
  }

  const drawClosed = (): void => {
    const shown = closed.filter((i) => !project || i.project === project)
    const lis = shown.map((i) => {
      const key = `i${i.id}`
      let li = closedRows.get(key)
      if (!li) {
        li = make('li', '')
        li.append(button('bu-row', '', () => openNote(key), key))
        closedRows.set(key, li)
        li.firstElementChild!.setAttribute('aria-haspopup', 'dialog')
      }
      const { by, why } = closedLine(i)
      fill(li.firstElementChild as HTMLElement, [first(i), i.project, i.closed, by, why], () => {
        const req = make('span', 'n-req', first(i))
        req.dir = 'auto'
        return [req, ...(why ? [make('span', 'n-said', why)] : []), make('small', '', `${projectName(i.project)}. ${by}, ${when(i.closed ?? i.created)}`)]
      })
      return li
    })
    place(found, lis)
    const keys = new Set(shown.map((i) => `i${i.id}`))
    for (const key of closedRows.keys()) if (!keys.has(key)) closedRows.delete(key)
  }
  const emptyClosed = (): string => (query.trim() ? `No closed issue matches “${query.trim()}”.` : 'No closed issues here yet.')

  const drawTools = (): void => {
    const names = [...new Set([...list!.issues, ...(list!.requests ?? []), ...closed].map((i) => i.project).concat(shownNeeds().flatMap((n) => n.agent?.tab ?? []), project || []))].sort()
    fill(picker, names, () => [new Option('All projects', ''), ...names.map((t) => new Option(projectName(t), t))])
    picker.value = project // a rebuilt or new picker starts on its first entry
    tabButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(tab === (i ? 'closed' : 'open'))))
  }

  const draw = (): void => {
    if (!live || document.hidden || !list) return
    off.hidden = list.available
    tools.hidden = !list.available
    stage.hidden = !list.available || tab !== 'open'
    page.hidden = !list.available || tab !== 'closed'
    if (!list.available) return closeNote(false)
    drawTools()
    keepFocus(host, tab === 'open' ? drawBoard : drawClosed, () => (tab === 'open' ? (areas.querySelector<HTMLElement>('li button') ?? tabButtons[0]) : search))
    // "Reopened" stays until the owner searches or switches
    if (tab === 'closed' && !said.dataset.note)
      setText(said, !found.childElementCount ? emptyClosed() : closed.length >= 200 ? 'Showing the newest 200. Search to find older ones.' : '')
    drawNote()
    box.draw()
  }

  /** What the cook did since it was last said; the first list only sets the starting point. */
  const announce = (l: BulletinList): void => {
    if (!l.cook) return
    // on a note that is the owner's now; by session, so a merge is not news
    const left = l.issues.flatMap((i) => ((i.state === 'stopped' || i.state === 'problem') && i.verdict && !i.checking && (!i.back || i.back.at === 'owner') ? [`${i.session} ${i.verdict.why}`] : []))
    const back = l.issues.flatMap((i) => (i.back?.at === 'sent' ? [`${i.session} ${i.back.n} ${i.verdict!.why}`] : []))
    if (told) {
      const shut = l.cook.closed - told.closed
      const more = left.filter((k) => !told!.left.has(k)).length
      const sent = back.filter((k) => !told!.left.has(k)).length
      const notesOf = (n: number): string => `${n} ${n === 1 ? 'note' : 'notes'}`
      const words = [shut > 0 ? `closed ${notesOf(shut)}` : '', more ? `left ${notesOf(more)} for you to check` : '', sent ? `sent ${notesOf(sent)} back` : ''].filter(Boolean)
      if (words.length) cookSaid.textContent = `The Bulletin cook ${words.join(' and ')}.`
    }
    told = { closed: l.cook.closed, left: new Set([...left, ...back]) }
  }
  /** The same for the helpers. */
  const announceHelp = (l: BulletinList): void => {
    const next = new Map(l.issues.flatMap((i) => (i.help ? [[i.id, i.help.at] as const] : [])))
    if (helped)
      for (const [id, at] of next) {
        if (helped.get(id) === at) continue
        if (at === 'working') cookSaid.textContent = 'A helper started on a problem.'
        else if (at === 'copy' || (helped.get(id) === 'working' && at !== 'failed')) cookSaid.textContent = 'A helper found the cause of a problem.'
        else if (at === 'failed' || at === 'back') cookSaid.textContent = 'A problem needs you: a helper could not solve it.'
      }
    helped = next
  }
  let asked = 0
  const load = async (): Promise<void> => {
    const mine = ++asked
    let next: BulletinList
    let old = closed
    try {
      next = await window.wall.bulletinList()
      if (tab === 'closed' && next.available) old = (await window.wall.bulletinSearch(query)).issues
    } catch {
      next = { available: false, issues: [] }
    }
    if (mine !== asked || !live) return
    list = next
    closed = old
    announce(next)
    announceHelp(next)
    showNotes(next.issues)
    draw()
    if (wanted && tab === 'open') (openNote(wanted), (wanted = ''))
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  search.oninput = () => {
    query = search.value
    delete said.dataset.note
    clearTimeout(timer)
    timer = setTimeout(() => void load(), 200)
  }

  // ---- the opened note ----
  const dialog = make('dialog', 'paper bu-dialog')
  const head = make('header', '')
  const body = make('div', 'bu-body')
  const facts = make('dl', '') // apart from the rest: a busy agent must not rebuild the buttons above it
  const acts = make('div', 'bu-acts')
  const form = make('div', 'bu-form')
  const failed = make('p', 'bu-failed')
  failed.setAttribute('role', 'alert')
  const copied = make('span', 'sr')
  copied.setAttribute('role', 'status')
  const shut = button('ib', '', () => closeNote(true), 'x')
  shut.title = 'Close this note'
  shut.setAttribute('aria-label', 'Close this note')
  shut.append(icon('x'))
  const big = make('span', 'bu-pin')
  big.setAttribute('aria-hidden', 'true')
  const state = make('span', 'bu-state')
  head.append(state, shut)
  dialog.append(big, head, body, acts, form, failed, copied)
  dialog.setAttribute('aria-labelledby', 'bu-req')
  document.body.append(dialog)
  let opened = '' // key of the opened note
  let asking: 'delete' | 'merge' | '' = ''

  const current = (): Note | undefined => {
    if (tab === 'closed') {
      const i = closed.find((c) => `i${c.id}` === opened)
      return i && { key: opened, group: 'closed', project: i.project, issue: i }
    }
    // a plain Needs you note that got its issue meanwhile is still the same note
    return every.find((n) => n.key === opened) ?? every.find((n) => `need:${n.need?.id}` === opened)
  }
  const box = requestBox(
    () => list,
    () => project,
    (key, words, where) => {
      if (words) cookSaid.textContent = words
      if (words && where !== project) project = '' // the note it leaves must be in view
      void load().then(() => {
        if (live && document.activeElement === document.body) (host.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`) ?? newOne).focus({ preventScroll: true })
      })
    }
  )
  const openNote = (key: string): void => {
    const waits = every.find((n) => n.key === key)?.request
    if (waits) return box.open(waits)
    opened = key
    asking = ''
    failed.textContent = copied.textContent = ''
    delete acts.dataset.sig // a "Copied" from last time goes
    drawNote()
    if (!opened) return
    dialog.showModal()
    body.scrollTop = 0
    shut.focus()
  }
  /** `back`: focus returns to what opened it. */
  function closeNote(back: boolean): void {
    if (!opened) return
    const key = opened
    opened = ''
    asking = ''
    if (dialog.open) dialog.close()
    if (back) (host.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`) ?? (tab === 'closed' ? search : tabButtons[0])).focus({ preventScroll: true })
  }
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    closeNote(true)
  })
  dialog.addEventListener('close', () => !dialog.open && opened && closeNote(true)) // the browser closed it by itself; a late event must not close a note opened since
  // the second half of a double-click is never an answer, and never closes what the first half opened
  dialog.addEventListener('click', (e) => {
    if (e.detail < 2) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }, true)
  // the dark around the note closes it, when the press began there too; the note's own margin does not
  const onDark = (e: MouseEvent): boolean => {
    const r = dialog.getBoundingClientRect()
    return e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
  }
  let pressedDark = false
  // braces: an on* handler that returns false cancels the event
  dialog.onpointerdown = (e) => {
    pressedDark = onDark(e)
  }
  dialog.onclick = (e) => {
    if (pressedDark && e.detail && onDark(e)) closeNote(true)
  }

  // here, not on 'cancel': the browser may close a dialog whatever 'cancel' says
  dialog.onkeydown = (e) => {
    if (e.key !== 'Escape' || !asking) return
    e.preventDefault()
    e.stopPropagation()
    cancelAsk()
  }
  const cancelAsk = (): void => {
    asking = ''
    drawNote()
    ;(acts.querySelector<HTMLElement>('[data-k="more"]') ?? shut).focus()
  }
  /** Run a change in main; the note goes, and focus moves to `then` when it is there. */
  const act = async (what: () => Promise<boolean>, sorry: string, then?: string): Promise<boolean> => {
    let ok = false
    try {
      ok = await what()
    } catch {
      /* said below */
    }
    if (!ok) return (failed.textContent = sorry), false
    closeNote(false)
    await load()
    if (!live) return true
    const at = then ? host.querySelector<HTMLElement>(`[data-k="${CSS.escape(then)}"]`) : null
    ;(at ?? (tab === 'closed' ? search : tabButtons[0])).focus({ preventScroll: true })
    return true
  }

  const actions = (n: Note): { main: HTMLElement[]; more: [string, () => void][] } => {
    const chef = chefOf(n)
    const main: HTMLElement[] = []
    const more: [string, () => void][] = []
    const go = (): void => {
      closeNote(false)
      openAgent(chef!.id)
    }
    const answer = n.need?.waiting && chef?.kind === 'launched'
    if (answer) main.push(button('btn main', 'Answer', go, 'answer'))
    const approval = n.need?.approval
    if (approval)
      main.push(
        button(n.need!.waiting ? 'btn' : 'btn main', 'Approve on the Board', () => {
          closeNote(false)
          showBoard(n.need!.id)
        }, 'board')
      )
    if (chef && !answer) main.push(button('btn', 'Open agent', go, 'agent'))
    const i = n.issue
    if (!i) return { main, more }
    const h = n.need ? undefined : i.help
    if (h?.at === 'none' && !h.why)
      main.push(
        button('btn main', 'Get help', (e) => {
          const b = e.currentTarget as HTMLButtonElement
          if (b.ariaDisabled) return // one press: the list with the helper in it comes a moment later
          b.ariaDisabled = 'true'
          const said = (why: string): void => {
            failed.textContent = why
            if (why) b.ariaDisabled = null
          }
          failed.textContent = ''
          window.wall.bulletinHelp(i.id).then((r) => said(r.why), () => said('Could not start a helper. Try again.'))
        }, 'help')
      )
    if (h?.text) {
      const copy = button('btn', 'Copy the advice', () => {
        const now = current()?.issue?.help?.text
        if (!now) return
        navigator.clipboard.writeText(now).then(
          () => {
            copied.textContent = 'Copied'
            void window.wall.bulletinHelpCopied(i.id)
          },
          () => (failed.textContent = 'Could not copy it. Try again.')
        )
      }, 'copyhelp')
      main.push(copy)
    }
    if (n.group === 'closed')
      main.push(
        button('btn main', 'Reopen', () => {
          void act(() => window.wall.bulletinReopen(i.id), 'Could not reopen it. Try again.').then((ok) => {
            if (!ok) return
            said.dataset.note = '1'
            said.textContent = 'Reopened. It is back under Open.'
          })
        }, 'reopen')
      )
    else {
      main.push(
        button('btn plain', 'Close', () => {
          closedByYou.add(n.key)
          void act(() => window.wall.bulletinClose(i.id), 'Could not close it. Try again.').then(() => closedByYou.delete(n.key))
        }, 'close')
      )
      if (i.verdict?.answer === 'not finished' && saidOf(n)) {
        const copy = button('btn', 'Copy message', () => {
          const now = current()?.issue?.verdict?.why // the button outlives a newer verdict
          if (!now) return
          navigator.clipboard.writeText(now).then(
            () => {
              copy.textContent = copied.textContent = 'Copied'
            },
            () => (failed.textContent = 'Could not copy it. Try again.')
          )
        }, 'copy')
        main.push(copy)
      }
      if (list!.issues.some((o) => o.id !== i.id && o.state !== 'closed')) more.push(['Merge into…', () => ask('merge')])
    }
    more.push(['Delete', () => ask('delete')])
    return { main, more }
  }

  const ask = (what: 'delete' | 'merge'): void => {
    asking = what
    drawNote()
    form.querySelector<HTMLElement>(what === 'merge' ? 'select' : '[data-k="keep"]')?.focus()
  }

  const drawForm = (n: Note): void => {
    const i = n.issue
    if (!i || !asking) return void fill(form, '', () => [])
    const keep = button('btn', asking === 'delete' ? 'Keep' : 'Cancel', cancelAsk, 'keep')
    if (asking === 'delete') {
      fill(form, ['delete', i.id], () => {
        const box = make('div', 'bu-confirm')
        box.setAttribute('role', 'group')
        box.setAttribute('aria-label', 'Confirm delete')
        const yes = button('btn danger', 'Delete', () => {
          void act(() => window.wall.bulletinDelete(i.id), 'Could not delete it. Try again.')
        }, 'yes')
        box.append(make('span', '', 'Delete this issue for good? The agents’ work stays.'), yes, keep)
        return [box]
      })
      return
    }
    fill(form, ['merge', i.id], () => {
      const label = make('label', '', 'Merge into')
      const select = make('select', 'field')
      select.id = label.htmlFor = 'bu-into'
      select.dataset.k = 'into'
      // dark, not gold: an Answer button above may be the one gold one
      const yes = button('btn dark', 'Merge', () => {
        const into = Number(select.value)
        if (!into) return
        void act(() => window.wall.bulletinMerge(i.id, into), 'Could not merge them. Try again.', `i${into}`)
      }, 'yes')
      const row = make('div', 'bu-row2')
      row.append(yes, keep)
      return [label, select, row]
    })
    const select = form.querySelector('select')!
    const near = (o: BulletinIssue): number => Number(o.project === i.project)
    const others = list!.issues.filter((o) => o.id !== i.id && o.state !== 'closed').reverse().sort((a, b) => near(b) - near(a))
    const was = select.value
    fill(select, others.map((o) => [o.id, first(o), o.project]), () => [new Option('Choose an issue', ''), ...others.map((o) => new Option(`${cut(first(o), 60)} (${projectName(o.project)})`, String(o.id)))])
    // never another issue in place of the one that was chosen
    select.value = others.some((o) => String(o.id) === was) ? was : ''
  }

  function drawNote(): void {
    if (!opened) return
    const n = current()
    if (!n) return closeNote(true) // its issue is gone
    opened = n.key
    const chef = chefOf(n)
    const i = n.issue
    keepFocus(dialog, () => {
      big.className = `bu-pin ${pinOf(n.group)}`
      state.className = `bu-state ${n.group}`
      setText(state, stateOf(n.group))
      const now = n.group === 'working' && chef ? summaryOf(chef).now : ''
      const shutBy = n.group === 'closed' ? closedLine(i!) : undefined
      const line = shutBy ? shutBy.by : n.group === 'working' && !i!.back ? '' : lineOf(n)
      const word = shutBy ? shutBy.why : saidOf(n)
      const cooks = chef && n.group !== 'stopped' && n.group !== 'checking' && n.group !== 'closed' ? cooksOf(chef).map((c) => c.title).join(', ') : ''
      const help = helpOf(n)
      fill(facts, [now, cooks, help?.cause, help?.fix], () => [['Now', now], ['Cooks', cooks], ['Cause', help?.cause ?? ''], ['Fix', help?.fix ?? '']].flatMap(([k, v]) => (v ? [make('dt', '', k), make('dd', '', v)] : [])))
      const cost = !n.need && i?.help?.at === 'none' && !i.help.why ? `A helper reads this session and its project’s files, and uses your Claude limits.${chef?.kind === 'launched' && !i.ended ? ' Its chef then gets the advice.' : ''} Helpers today: ${list!.helpers?.today ?? 0} of ${A_DAY}.` : ''
      fill(body, [n.group, n.project, i?.messages, cost, line, word, n.need?.waiting, chef?.id, chef?.kind, chef?.title, chef && lookOf(chef.id), i?.closed], () => {
        const h = make('h2', 'bu-req', requestOf(n))
        h.id = 'bu-req'
        h.dir = 'auto'
        const out: HTMLElement[] = [h]
        if (line) out.push(make('p', `bu-line ${n.group}`, line))
        if (word) out.push(make('p', 'bu-word', word))
        if (cost) out.push(make('p', 'bu-quiet', cost))
        if (n.need?.waiting && chef?.kind !== 'launched') out.push(make('p', 'bu-quiet', 'Answer it in its own window.'))
        if (chef && !n.need && i?.verdict?.answer === 'waiting') out.push(make('p', 'bu-quiet', 'Answer in its terminal. An answer in Chat does not count here.'))
        if (i && i.messages.length > 1) {
          const ul = make('ul', 'bu-more')
          ul.setAttribute('aria-label', 'Later messages')
          ul.append(...i.messages.slice(1).map((m) => Object.assign(make('li', '', m.text), { dir: 'auto' })))
          out.push(ul)
        }
        const by = make('p', 'bu-by')
        if (chef) {
          const who = button('who', '', () => {
            closeNote(false)
            openAgent(chef.id)
          }, 'chef')
          who.setAttribute('aria-label', `Open head chef, ${chef.title}`)
          who.append(faceEl(chef, 24), make('span', '', chef.title))
          by.append(who)
        } else by.append(make('span', '', n.need ? UNFOUND : i?.ended ? 'Session ended' : 'No agent right now'))
        by.append(make('span', '', projectName(n.project)))
        if (i) by.append(make('span', '', `Asked ${when(i.created)}`))
        if (i?.closed) by.append(make('span', '', `Closed ${when(i.closed)}`))
        out.push(by, facts)
        return out
      })
      const { main, more } = actions(n)
      // rebuilt only when the set of actions changes, so focus and an open menu survive updates
      fill(acts, [n.key, main.map((b) => b.textContent), more.map(([t]) => t), chef?.id, n.need?.approval && n.need.id, i?.verdict?.why], () => {
        if (!more.length) return main
        const menu = make('div', 'bu-menu')
        menu.id = 'bu-menu'
        menu.popover = 'auto'
        menu.setAttribute('role', 'menu')
        menu.setAttribute('aria-label', 'More actions')
        more.forEach(([text, run], at) => {
          const item = button('', text, () => {
            menu.hidePopover()
            run()
          }, `menu:${text}`)
          item.setAttribute('role', 'menuitem')
          item.autofocus = !at
          menu.append(item)
        })
        menu.onkeydown = (e) => {
          const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
          if (!by) return
          e.preventDefault()
          const all = [...menu.children] as HTMLElement[]
          all[(all.indexOf(document.activeElement as HTMLElement) + by + all.length) % all.length].focus()
        }
        const toggle = button('btn plain', 'More', () => {}, 'more')
        toggle.popoverTargetElement = menu
        toggle.setAttribute('aria-haspopup', 'menu')
        toggle.append(icon('chev'))
        return [...main, toggle, menu]
      })
      drawForm(n)
    }, () => dialog.querySelector<HTMLElement>('[data-k="more"]') ?? shut)
  }

  viewing = (key) => {
    project = '' // it must be in view
    wanted = key
    if (tab !== 'open') tabButtons[0].click()
    void load()
  }
  const offs = [onAgentsChanged(draw), onLeftData(draw), window.wall.onBulletin(() => void load())]
  const seen = (): void => {
    stopCarry()
    drawn = null // what changed while hidden is simply there
    draw()
  }
  document.addEventListener('visibilitychange', seen)
  const switched = (): void => void load()
  window.addEventListener('cook-setting', switched)
  const ro = new ResizeObserver(() => {
    stopCarry()
    fit()
    if (!stage.hidden) countBelow()
  })
  ro.observe(host)
  // a move to a screen with another scale may leave the size alone
  let scale: MediaQueryList
  const rescale = (): void => {
    stopCarry()
    watchScale()
    fit()
  }
  const watchScale = (): void => {
    scale = matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
    scale.addEventListener('change', rescale, { once: true })
  }
  watchScale()
  fit()
  draw()
  drawn = null // that was the data kept from last time: nothing is carried from it
  void load()

  return () => {
    live = false
    viewing = undefined
    stopCarry()
    guard.stop()
    clearTimeout(timer)
    ro.disconnect()
    scale.removeEventListener('change', rescale)
    offs.forEach((f) => f())
    document.removeEventListener('visibilitychange', seen)
    window.removeEventListener('cook-setting', switched)
    opened = ''
    box.dispose()
    dialog.remove()
    tools.remove()
  }
})
