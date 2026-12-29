import type { Layout } from '../shared/types'

export type View = 'graph' | 'kitchen' | 'bulletin' | 'chat' | 'board' | 'memory'

const $ = (id: string): HTMLElement => document.getElementById(id)!
const draws = new Map<View, (host: HTMLElement) => void | (() => void)>()
let teardown: void | (() => void) // returned by the shown view's draw; run when switching away
let screen: NonNullable<Layout['screen']> = 'kitchen'
let mode: NonNullable<Layout['mode']> = 'scene'
let chosen = false // the owner clicked before the saved choice arrived: theirs wins
const view = (): View => (screen === 'kitchen' && mode === 'graph' ? 'graph' : screen)
const tabs = document.querySelectorAll<HTMLElement>('#toolbar [data-view]')
const modes = document.querySelectorAll<HTMLElement>('#toolbar [data-mode]')

/** Tasks that own a view plug in here. Drawn into the empty view host whenever the view is shown; an unregistered view stays empty. */
export function registerView(v: View, draw: (host: HTMLElement) => void | (() => void)): void {
  draws.set(v, draw)
  if (v === view()) show()
}

function show(): void {
  if (typeof teardown === 'function') teardown()
  teardown = undefined
  const host = $('view')
  host.replaceChildren()
  host.dataset.view = view()
  for (const b of tabs) b.dataset.view === screen ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')
  for (const b of modes) b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
  $('mode').hidden = screen !== 'kitchen'
  teardown = draws.get(view())?.(host)
}

function choose(s: typeof screen, m: typeof mode): void {
  chosen = true
  if (s === screen && m === mode) return
  ;[screen, mode] = [s, m]
  show()
  void window.wall.setLayout({ screen, mode }).catch(() => {})
}

for (const b of tabs) b.onclick = () => choose(b.dataset.view as typeof screen, mode)
for (const b of modes) b.onclick = () => choose(screen, b.dataset.mode as typeof mode)
show()
void window.wall.getLayout().then((l) => {
  if (chosen) return
  const before = view()
  ;[screen, mode] = [l.screen ?? 'kitchen', l.mode ?? 'scene']
  if (view() !== before) show()
  else for (const b of modes) b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
}, () => {})
