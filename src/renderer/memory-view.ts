import { registerView } from './map'
import { currentTab, onAgentsChanged } from './panels'
import { openSettings } from './settings'
import { projectName } from './tree-model'
import type { MemoryRow } from '../shared/types'

const KINDS = { decision: 'Decisions', convention: 'Conventions', learning: 'Learnings' } as const

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}
const button = (cls: string, text: string, label: string, fn: (e: MouseEvent) => void): HTMLButtonElement => {
  const b = el('button', cls, text)
  b.type = 'button'
  b.setAttribute('aria-label', label)
  b.onclick = fn
  return b
}

registerView('memory', (host) => {
  const query = el('input', 'field m-search')
  query.type = 'search'
  query.placeholder = 'Search what agents remember…'
  query.setAttribute('aria-label', 'Search memory')
  const only = button('switch', '', 'This project only', () => {
    only.setAttribute('aria-checked', String(only.getAttribute('aria-checked') !== 'true'))
    void search()
  })
  only.setAttribute('role', 'switch')
  only.setAttribute('aria-checked', 'false')
  const tools = el('div', 'm-tools')
  const lab = el('div', 'm-only')
  const project = el('span', 'nm')
  lab.append(project, only)
  let tab = ''
  const name = (): void => {
    tab = currentTab()
    project.textContent = `Only ${projectName(tab)}`
    only.setAttribute('aria-label', project.textContent)
    lab.title = project.textContent
  }
  tools.append(query, lab)
  const rows = el('div')
  const files = el('div')
  const page = el('div', 'm-page')
  const inner = el('div', 'm-inner')
  inner.append(tools, rows, el('h2', '', 'Your Claude auto-memory'), files)
  page.append(inner)
  host.append(page)

  let timer: ReturnType<typeof setTimeout> | undefined
  const say = (text: string): void => rows.replaceChildren(el('p', 'm-quiet', text))
  const search = async (): Promise<void> => {
    name()
    let found: MemoryRow[]
    try {
      found = await window.wall.memorySearch({ query: query.value, namespace: only.getAttribute('aria-checked') === 'true' ? tab : undefined })
    } catch {
      return say('Could not load memory')
    }
    if (!found.length)
      return say(query.value.trim() ? `Nothing remembered matches “${query.value.trim()}”.` : 'Nothing remembered yet. Agents save decisions, conventions and learnings here as they work.')
    rows.replaceChildren(
      ...(Object.keys(KINDS) as (keyof typeof KINDS)[]).flatMap((kind) => {
        const list = found.filter((m) => m.kind === kind)
        if (!list.length) return []
        const sec = el('section')
        const ul = el('ul')
        ul.append(...list.map(row))
        sec.append(el('h2', '', KINDS[kind]), ul)
        return [sec]
      })
    )
  }
  const row = (m: MemoryRow): HTMLElement => {
    const li = el('li', 'm-row')
    const text = el('div', '', m.text)
    text.append(el('small', '', `${projectName(m.namespace)}, ${new Date(m.ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`))
    const acts = el('div', 'm-acts')
    // Forget takes two answers, and Keep sits where Forget was, so a double-click keeps.
    const rest = (): HTMLButtonElement => {
      const b = button('btn plain', 'Forget', `Forget memory: ${m.text}`, ask)
      acts.replaceChildren(b)
      return b
    }
    const ask = (): void => {
      const keep = button('btn', 'Keep', 'Keep this memory', () => rest().focus())
      const yes = button('btn danger', 'Forget', `Confirm forget memory: ${m.text}`, (e) => {
        if (e.detail > 1) return // the second half of a double-click is never an answer
        void window.wall.memoryForget(m.id).then(
          () => (query.focus(), search()),
          () => say('Could not forget that memory')
        )
      })
      acts.replaceChildren(el('span', '', 'Forget this?'), yes, keep)
      keep.focus()
    }
    // braces: an on* handler that returns false cancels the key
    acts.onkeydown = (e) => {
      if (e.key === 'Escape') rest().focus()
    }
    acts.addEventListener('focusout', () => setTimeout(() => acts.childElementCount > 1 && !acts.contains(document.activeElement) && rest()))
    rest()
    li.append(text, acts)
    return li
  }

  let shown = '' // so a reload that changes nothing keeps open files open
  const loadFiles = (): void =>
    void window.wall.memoryFiles().then(
      (list) => {
        const next = JSON.stringify(list ?? null)
        if (next === shown) return
        shown = next
        if (list) return void files.replaceChildren(...list.map((f) => {
          const d = el('details')
          d.append(el('summary', '', f.name), el('pre', '', f.text))
          return d
        }))
        const off = el('div', 'm-off')
        off.append(
          el('p', 'm-quiet', 'Off. When on, the files in your Claude memory folder are listed here to read. They stay on this computer.'),
          button('btn', 'Turn on in Settings', 'Turn on in Settings', () => void openSettings('Data'))
        )
        files.replaceChildren(off)
      },
      () => files.replaceChildren(el('p', 'm-quiet', 'Could not read memory files'))
    )
  query.oninput = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void search(), 200)
  }
  window.addEventListener('settings-closed', loadFiles)
  // opening another agent changes what "this project" is
  const off = onAgentsChanged(() => {
    if (currentTab() === tab) return
    name()
    if (only.getAttribute('aria-checked') === 'true') void search()
  })
  void search()
  loadFiles()
  return () => {
    clearTimeout(timer)
    off()
    window.removeEventListener('settings-closed', loadFiles)
  }
})
