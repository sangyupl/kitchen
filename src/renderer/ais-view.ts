// Add an AI: a section of Settings, opened from Everyone too. A key goes in here once and never comes back to the page.
import { button, el as make, setText } from './left-column'
import { aiFace } from './face'
import { AI_FREE, aiFree, aiTo } from '../shared/ais'
import type { AiCompany, AisState } from '../shared/types'

const MAX = 3
const FAILED = 'Kitchen could not do it. Try again.'
const link = (cls: string, text: string, href: string): HTMLAnchorElement => {
  const a = make('a', cls, text)
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

interface Card { node: HTMLElement; body: HTMLElement; say(text: string, ...more: HTMLElement[]): void }
function card(name: string, face: string, about: string[]): Card {
  const node = make('section', 'ai-card')
  const head = make('div', 'ai-head')
  const words = make('div')
  const title = make('h4', '', name)
  title.tabIndex = -1
  words.append(title, ...about.map((t) => make('p', 'st-desc', t)))
  head.append(aiFace(face, 48), words)
  const body = make('div', 'ai-body')
  const status = make('p', 'ai-say')
  status.setAttribute('role', 'status')
  node.setAttribute('aria-label', name)
  node.append(head, body, status)
  return { node, body, say: (text, ...more) => (status.replaceChildren(text, ...more.flatMap((m) => [' ', m])), text && status.scrollIntoView({ block: 'nearest' })) }
}
/** What was pressed is gone after a redraw: the keyboard goes on at the card's name, never on a button that undoes it. */
const refocus = (c: Card): void => {
  if (c.node.isConnected && document.activeElement === document.body) c.node.querySelector('h4')!.focus()
}

export function aisSection(): HTMLElement[] {
  const intro = make('p', 'st-note', 'A connected AI is a member of Everyone: write @ and its name there. It only talks. It has no files, no commands and no part of this computer. It sees what you wrote to AIs since it was connected and what they answered you, never what your chefs write. When a chef wants to ask it something, you see the text first.')
  const unsafe = make('p', 'st-note', 'This computer cannot keep a key safely, so a connection lasts only until Kitchen closes.')
  unsafe.hidden = true
  const google = card('Gemini', 'ai:google', ['Free, with a daily limit. For people of 18 and over.', AI_FREE])
  const chatgpt = card('ChatGPT', 'ai:openai', ['Uses your own ChatGPT plan and its limits. The Free plan may be refused.'])
  const more = card('More AIs, through OpenRouter', 'ai:or:', ['Free models: 50 questions a day in all. Grok, ChatGPT and Gemini need credit you buy there.', 'Free models may be read or used for training: send nothing private. Some may not answer, because Kitchen asks for companies that do not keep your text.'])

  const gone = (c: Card, company: string, page: string): void => c.say('Deleted from this computer.', link('st-link', `Cancel it at ${company} too`, page))
  const off = (c: Card, what: AiCompany, company: string, page: string): HTMLButtonElement => {
    const b = button('btn', 'Disconnect', () => {
      b.disabled = true
      window.wall.aisDisconnect(what).then(
        (s) => (draw(s), gone(c, company, page), refocus(c)),
        () => ((b.disabled = false), c.say(FAILED))
      )
    })
    b.setAttribute('aria-label', `Disconnect ${company}`)
    return b
  }
  const reload = async (c: Card): Promise<void> => (draw(await window.wall.aisState()), refocus(c))

  function drawGoogle(on: boolean): void {
    if (on) {
      const row = make('div', 'ai-row')
      row.append(make('p', 'ai-on', 'Connected. In Everyone, write @Gemini and your question.'), off(google, 'google', 'Google', 'https://aistudio.google.com/apikey'))
      return google.body.replaceChildren(row)
    }
    const get = make('div', 'ai-row')
    get.append(make('p', '', '1. Google’s page opens. Sign in, create a key and copy it.'), link('btn', 'Get my key', 'https://aistudio.google.com/apikey'))
    const form = make('form', 'ai-row')
    const label = make('label', '', '2. Paste the key')
    const input = make('input', 'field')
    input.type = 'password'
    input.id = 'ai-key'
    input.autocomplete = 'off'
    input.maxLength = 200
    label.htmlFor = input.id
    const go = make('button', 'btn main', 'Connect')
    go.disabled = true
    input.oninput = () => ((go.disabled = !input.value.trim()), google.say(''))
    form.onsubmit = (e) => {
      e.preventDefault()
      if (go.disabled) return
      go.disabled = true
      google.say('Asking Google…')
      window.wall
        .aisKey(input.value)
        .catch(() => FAILED)
        .then((why) => {
          input.value = ''
          if (!why) return void reload(google).then(() => google.say(''))
          input.focus()
          google.say(why)
        })
    }
    form.append(label, input, go)
    google.body.replaceChildren(get, form)
  }

  /** The row to sign in at a company in the browser. */
  function signIn(c: Card, what: 'openai' | 'openrouter', text: string, name: string, then: string, signing: boolean): void {
    const row = make('div', 'ai-row')
    // also for a page opened while an earlier one still waits: both get the same answer
    const wait = (): void => {
      c.say(then)
      row.replaceChildren(make('p', '', 'Waiting for the browser…'), button('btn', 'Cancel', () => window.wall.aisCancel()))
      refocus(c)
      void window.wall
        .aisSignIn(what)
        .catch(() => FAILED)
        .then((why) => {
          if (!row.isConnected) return // another page waits too, or it was drawn again
          c.body.dataset.on = '' // draw it again
          c.say(why)
          void reload(c)
        })
    }
    const go = button('btn', name, wait)
    if (what === 'openrouter') go.setAttribute('aria-label', 'Connect OpenRouter')
    row.append(make('p', '', text), go)
    c.body.replaceChildren(row)
    if (signing) wait()
  }

  function drawChatGpt(on: boolean, signing: boolean): void {
    if (!on) return signIn(chatgpt, 'openai', 'You sign in at OpenAI in your browser and allow Kitchen to use your plan.', 'Continue with ChatGPT', 'Your browser opens. Sign in there and press Allow.', signing)
    const row = make('div', 'ai-row')
    row.append(make('p', 'ai-on', 'Connected. In Everyone, write @ChatGPT and your question.'), off(chatgpt, 'openai', 'OpenAI', 'https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites'))
    chatgpt.body.replaceChildren(row)
  }

  function drawMore(on: boolean, picked: string[], signing = false): void {
    if (!on) return signIn(more, 'openrouter', 'You sign in at OpenRouter and allow Kitchen. It asks for at most 5 dollars and 90 days; you can change both there.', 'Connect', 'Your browser opens. Sign in there and press Authorize.', signing)
    const row = make('div', 'ai-row')
    const text = make('p', 'ai-on')
    row.append(text, off(more, 'openrouter', 'OpenRouter', 'https://openrouter.ai/settings/keys'))
    const list = make('fieldset', 'ai-list')
    list.append(make('legend', '', `Pick up to ${MAX}`), make('p', 'st-desc', 'Reading today’s list…'))
    more.body.replaceChildren(row, list)
    const count = (): void => setText(text, picked.length ? 'Connected. In Everyone, write @ and pick one of them.' : 'Connected. Now pick who joins Everyone.')
    count()
    void window.wall
      .aisModels()
      .catch(() => undefined)
      .then((models) => {
        if (!models) return list.lastElementChild!.replaceWith(make('p', 'st-desc', 'The list could not be read.'), button('btn', 'Try again', () => (drawMore(true, picked), refocus(more))))
        const boxes: HTMLInputElement[] = []
        const limit = (): void => boxes.forEach((b) => (b.disabled = !b.checked && picked.length >= MAX))
        const rows = models.map((m) => {
          const l = make('label', 'ai-model')
          const b = make('input', 'check')
          b.type = 'checkbox'
          b.checked = picked.includes(m.id)
          b.onchange = () => {
            const was = picked
            picked = b.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id)
            limit()
            window.wall.aisPick(picked).then(
              () => (count(), more.say('')),
              () => ((picked = was), (b.checked = was.includes(m.id)), limit(), more.say(FAILED))
            )
          }
          boxes.push(b)
          const nm = make('span', 'nm', m.name)
          nm.dir = 'auto'
          l.append(b, aiFace(m.id, 24), nm, make('span', 'st-desc', `${aiTo(m.id).replace('OpenRouter and ', '')}, ${aiFree(m.id) ? 'free' : 'needs credit'}`))
          return l
        })
        list.lastElementChild!.replaceWith(...(rows.length ? rows : [make('p', 'st-desc', 'No models today.')]))
        limit()
      })
  }

  function draw(s: AisState): void {
    unsafe.hidden = s.saves
    if (google.body.dataset.on !== String(s.google)) drawGoogle(s.google)
    google.body.dataset.on = String(s.google)
    if (chatgpt.body.dataset.on !== String(s.openai)) drawChatGpt(s.openai, s.signing === 'openai')
    chatgpt.body.dataset.on = String(s.openai)
    drawMore(s.openrouter, s.picked, s.signing === 'openrouter')
  }
  void window.wall.aisState().then((s) => (draw(s), s.said && chatgpt.say(s.said)), () => setText(intro, 'Kitchen could not read what is connected. Close Settings and open it again.'))
  const box = make('section', 'st-group ai-page')
  box.append(make('h3', 'st-gh', 'Add an AI'), intro, unsafe, chatgpt.node, google.node, more.node)
  return [box]
}
