// The New request box: also where a request that waits under Waiting is changed, sent, taken back or thrown away.
import { addLaunched, askContinue, getAgents, onAgentsChanged, openAgent } from './panels'
import { button, el as make, place } from './left-column'
import { chefsFor, requestLine, type Pick } from './bulletin-model'
import { faceEl, lookOf } from './face'
import { icon } from './icons'
import { projectName } from './tree-model'
import type { BulletinList, BulletinRequest } from '../shared/types'

// what was written and not saved, so closing the box loses nothing: 'new', or the request's id
const drafts = new Map<string, { text: string; folder: string }>()

/** `closed`: the box is gone; `key` = the note it leaves behind. `said` goes to screen readers. */
export function requestBox(getList: () => BulletinList | undefined, project: () => string, closed: (key: string, said: string, project: string) => void) {
  const dialog = make('dialog', 'paper bu-dialog bu-ask')
  dialog.setAttribute('aria-labelledby', 'nr-h')
  const pin = make('span', 'bu-pin')
  pin.setAttribute('aria-hidden', 'true')
  const title = make('h2', '')
  title.id = 'nr-h'
  const shut = button('ib', '', () => close(), 'x')
  shut.title = 'Close, keep what I wrote until Kitchen closes'
  shut.setAttribute('aria-label', shut.title)
  shut.append(icon('x'))
  const head = make('header', '')
  head.append(title, shut)
  const body = make('div', 'bu-body')
  const why = make('p', 'bu-line stopped')
  const text = make('textarea', 'field')
  text.id = 'nr-text'
  text.rows = 4
  text.maxLength = 2000
  text.placeholder = 'For example: the menu covers the logo on my phone'
  const label = make('label', '', 'What do you want done?')
  label.htmlFor = text.id
  const breaks = make('p', 'bu-quiet', 'It is typed into the chef’s terminal: line breaks become spaces.')
  const where = make('select', 'field')
  where.id = 'nr-where'
  const whereLabel = make('label', '', 'Project')
  whereLabel.htmlFor = where.id
  const chefs = make('fieldset', '')
  const rows = new Map<string, { row: HTMLLabelElement; input: HTMLInputElement; face: HTMLElement; name: HTMLElement; badge: HTMLElement; note: HTMLElement }>()
  const legend = make('legend', '', 'Who should get it?')
  const list = make('div', '')
  chefs.append(legend, list)
  body.append(why, label, text, breaks, whereLabel, where, chefs)
  const acts = make('div', 'bu-acts')
  const failed = make('p', 'bu-failed')
  failed.setAttribute('role', 'alert')
  dialog.append(pin, head, body, acts, failed)
  document.body.append(dialog)

  let id: number | undefined // the request that is open; undefined = a new one
  let open = false
  let to = '' // who was suggested or picked when the owner last looked: it never changes by itself
  let busy = false

  const current = (): BulletinRequest | undefined => (id === undefined ? undefined : getList()?.requests?.find((r) => r.id === id))
  const placeOf = () => getList()?.places?.find((p) => p.folder === where.value)
  const key = (): string => String(id ?? 'new')
  const picks = (): Pick[] => chefsFor([...getAgents().values()], where.value, new Set((getList()?.requests ?? []).flatMap((r) => (r.state === 'queued' && r.id !== id ? [r.agent] : []))), getList()?.waiting)

  function close(note = id === undefined ? 'new' : `r${id}`, said = ''): void {
    if (!open) return
    open = false
    if (dialog.open) dialog.close()
    closed(note, said, placeOf()?.project ?? '')
  }

  async function save(how: 'keep' | 'send' | 'new' | 'copied', said: string, agent?: string): Promise<boolean> {
    if (busy) return false
    busy = true
    failed.textContent = ''
    let r: { why: string; launched?: string }
    try {
      r = await window.wall.requestSave({ ...(id === undefined ? {} : { id }), text: text.value, folder: where.value, how, ...(agent ? { agent } : {}) })
    } catch {
      r = { why: 'Could not save it. Try again.' }
    }
    busy = false
    if (r.launched) addLaunched(r.launched, placeOf()?.project ?? 'home')
    // a failed start has kept a new request all the same: a second press must not make another
    if (r.why.startsWith('Kept')) {
      drafts.delete(key())
      close(undefined, r.why)
      return false
    }
    if (r.why) return (failed.textContent = r.why), false
    drafts.delete(key())
    close(undefined, said)
    return true
  }

  function drawChefs(): void {
    const all = picks()
    if (!to) to = all[0].id
    if (!all.some((p) => p.id === to)) to = 'gone' // the one chosen has left: the owner chooses again
    for (const [k, r] of rows) if (!all.some((p) => p.id === k)) (r.row.remove(), rows.delete(k))
    place(
      list,
      all.map((p, at) => {
        let r = rows.get(p.id)
        if (!r) {
          const row = make('label', 'nr-pick')
          const input = make('input', '')
          input.type = 'radio'
          input.name = 'nr-chef'
          input.onchange = () => {
            to = p.id
            draw()
          }
          const face = make('span', '')
          const name = make('strong', '')
          const badge = make('span', 'nr-sug', 'Suggested')
          const note = make('small', '')
          const words = make('span', '')
          words.append(name, ' ', badge, note)
          row.append(input, face, words)
          rows.set(p.id, (r = { row, input, face, name, badge, note }))
        }
        r.input.checked = to === p.id
        if (p.agent && r.face.dataset.look !== String(lookOf(p.id))) {
          r.face.dataset.look = String(lookOf(p.id))
          r.face.replaceChildren(faceEl(p.agent, 24))
        }
        if (r.name.textContent !== p.name) r.name.textContent = p.name
        r.badge.hidden = at > 0
        if (r.note.textContent !== p.note) r.note.textContent = p.note
        return r.row
      })
    )
  }

  function draw(): void {
    if (!open) return
    const r = current()
    if (id !== undefined && !r) return close(undefined, '') // its chef has read it: it is an ordinary note now
    const mine = !r || r.state === 'kept'
    title.textContent = !r ? 'New request' : mine ? 'Kept request' : 'Waiting'
    const chef = getAgents().get(r?.agent ?? '')
    why.textContent = r ? requestLine(r, chef) : ''
    why.hidden = !why.textContent
    text.readOnly = !mine
    where.disabled = !mine
    chefs.hidden = !mine
    if (mine) drawChefs()
    const pick = mine ? picks().find((p) => p.id === to) : undefined
    breaks.hidden = pick?.how !== 'send' || !text.value.trim().includes('\n')
    const sig = JSON.stringify([key(), r?.state, mine, pick?.how, pick?.id, !!chef])
    if (acts.dataset.sig !== sig) {
      acts.dataset.sig = sig
      const had = acts.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined
      const out: HTMLElement[] = []
      if (!mine) {
        out.push(button('btn dark', r!.state === 'queued' ? 'Take back' : 'Edit it again', () => void window.wall.requestBack(id!).then((ok) => ok || (failed.textContent = 'Could not take it back. Try again.')), 'main'))
        if (chef) out.push(button('btn', 'Open agent', () => (close('', ''), openAgent(chef.id)), 'agent'))
      } else {
        if (pick?.how === 'copy') {
          const name = pick.name
          out.push(
            button('btn main', 'Copy message', () => {
              navigator.clipboard.writeText(text.value.trim()).then(
                () => void save('copied', `Copied. Paste it into the terminal of ${name}.`, pick.id),
                () => (failed.textContent = 'Could not copy it. Try again.')
              )
            }, 'main'),
            button('btn', 'Continue here', () => void save('keep', 'Kept. Continue the session here and write one message there, then send this.').then((ok) => ok && askContinue(pick.id)), 'here')
          )
        } else if (pick?.how === 'new') out.push(button('btn main', 'Start a new chef (uses your Claude limits)', () => void save('new', 'Starting a new chef.'), 'main'))
        else out.push(button('btn main', 'Send', () => pick && void save('send', `It goes to ${pick.name}.`, pick.id), 'main'))
        out.push(button('btn', 'Keep for later', () => void save('keep', 'Kept under Waiting.'), 'keep'))
      }
      if (r)
        out.push(
          button('btn plain', 'Throw away', (e) => {
            const b = e.currentTarget as HTMLElement
            if (b.textContent === 'Throw away') return void (b.textContent = 'Throw away for good') // the second press does it
            void window.wall.requestDrop(r.id).then((ok) => {
              if (!ok) return void (failed.textContent = 'Could not throw it away. Try again.')
              drafts.delete(String(r.id))
              close(undefined, 'Thrown away.')
            })
          }, 'drop')
        )
      acts.replaceChildren(...out)
      if (had !== undefined) (acts.querySelector<HTMLElement>(`[data-k="${had}"]`) ?? shut).focus()
    }
    const empty = !text.value.trim()
    for (const k of ['main', 'keep', 'here']) {
      const b = mine && acts.querySelector<HTMLButtonElement>(`[data-k="${k}"]`)
      if (b) b.disabled = empty || (k === 'main' && !pick)
    }
  }

  const written = (): void => {
    drafts.set(key(), { text: text.value, folder: where.value })
    draw()
  }
  text.oninput = written
  where.onchange = () => {
    to = '' // another project: another suggestion
    written()
  }
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    close()
  })
  dialog.addEventListener('close', () => !dialog.open && close())
  dialog.addEventListener('click', (e) => {
    // the second half of a double-click never sends what the first half opened
    if (e.detail < 2 || e.target === text) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }, true)
  const off = onAgentsChanged(draw)

  return {
    dialog,
    draw,
    open(request?: BulletinRequest): void {
      id = request?.id
      open = true
      to = ''
      failed.textContent = ''
      delete acts.dataset.sig
      const places = getList()?.places ?? []
      const twice = (p: string): boolean => places.filter((x) => x.project === p).length > 1
      where.replaceChildren(...places.map((p) => new Option(twice(p.project) ? `${projectName(p.project)} (${p.folder})` : projectName(p.project), p.folder)))
      const was = drafts.get(key())
      text.value = was?.text ?? request?.text ?? ''
      where.value = was?.folder ?? request?.folder ?? places.find((p) => p.project === project())?.folder ?? places[0]?.folder ?? ''
      if (where.selectedIndex < 0) where.selectedIndex = 0
      draw()
      dialog.showModal()
      body.scrollTop = 0
      ;(text.readOnly ? shut : text).focus()
    },
    dispose(): void {
      open = false
      off()
      dialog.remove()
    }
  }
}
