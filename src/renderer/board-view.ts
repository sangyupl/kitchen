import { registerView } from './map'
import { boardPick, currentTab, getAgents, onAgentsChanged, openAgent } from './panels'
import { allTodos, chefPlanList, onLeftData } from './left-column'
import { boardChoices, boardColumns, pickChef, pickedTasks, taskChoices } from './board-model'
import { closedEl, onTaskState, tasksPart, taskState } from './tasks-view'
import { approveGuard } from './approve-guard'
import { faceEl, lookOf } from './face'

const COLS = {
  todo: ['To do', 'Nothing waiting'],
  doing: ['Doing', 'Nothing in progress'],
  review: ['In review', 'Nothing to approve'],
  done: ['Done', 'Nothing finished yet']
} as const

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}

registerView('board', (host) => {
  const clicked = new Set<string>() // Approve stays disabled after a click until the next update
  let lastKey = ''
  const picker = make('select', 'field')
  picker.setAttribute('aria-label', 'Plan or shared tasks the board shows')
  picker.onchange = () => {
    boardPick.chef = picker.value
    draw()
  }
  document.getElementById('tools')!.append(picker)
  const guard = approveGuard(() => host.querySelectorAll('.b-card .btn').forEach((b) => b.setAttribute('aria-disabled', 'false')))

  const tasks = tasksPart()

  const draw = (): void => {
    const plans = chefPlanList()
    const choices = boardChoices(plans, (lead) => getAgents().get(lead)?.title)
    const shared = pickedTasks(taskState(), boardPick.chef)
    const id = shared ? boardPick.chef : pickChef(choices, boardPick.chef, boardPick.tab, currentTab())
    if (boardPick.chef && id) boardPick.chef = id // the picked one left: stay on what took its place
    boardPick.tab = choices.find((c) => c.id === id)?.tab ?? boardPick.tab
    const lists = taskChoices(taskState())
    const entries = [...(choices.length || !lists.length ? choices : [{ id: '', label: 'No plan yet' }]), ...lists]
    const sig = JSON.stringify(entries)
    if (picker.dataset.sig !== sig) {
      picker.dataset.sig = sig
      picker.replaceChildren(...entries.map((c) => new Option(c.label, c.id)))
    }
    picker.value = shared === 'closed' ? lists[0].id : id
    picker.hidden = !entries.length
    if (shared) {
      lastKey = ''
      if (shared === 'closed') return host.replaceChildren(closedEl())
      tasks.paint(shared)
      if (host.firstChild !== tasks.node) host.replaceChildren(tasks.node)
      return
    }
    const plan = plans.find((p) => p.lead === id)
    const steps = plan?.plan?.steps ?? []
    const lead = getAgents().get(id)
    const ended = lead?.status === 'done' || lead?.status === 'failed'
    const key = JSON.stringify([id, plan?.session, lead?.kind, ended, lead?.title, lead && lookOf(lead.id), steps, allTodos().filter((t) => t.source === 'approval')])
    if (key === lastKey && host.firstChild) return // keep clicks and focus between identical flushes
    clicked.clear()
    lastKey = key
    if (!steps.length) {
      const none = make('div', 'b-none')
      none.append(make('h2', '', 'No plan yet'), make('p', '', 'When an agent writes a plan with the TodoWrite tool, its steps appear here, and you approve the finished ones. Newer Claude models rarely do: use the shared tasks, in the list at the top right.'))
      host.replaceChildren(none)
      return
    }
    const cols = boardColumns(steps, allTodos(), plan?.session)
    guard.cards(JSON.stringify([id, plan?.session, lead?.kind, ended, cols.review.map((s) => s.task)])) // what decides where each Approve sits
    const focused = host.contains(document.activeElement) ? (document.activeElement?.getAttribute('aria-label') ?? '') : null
    const board = make('div', 'b-board')
    for (const name of Object.keys(COLS) as (keyof typeof COLS)[]) {
      const [title, none] = COLS[name]
      const col = make('section', 'b-col')
      const h = make('h2', '', title)
      h.append(make('span', '', String(cols[name].length)))
      col.append(h)
      if (!cols[name].length) col.append(make('p', 'b-empty', none))
      for (const s of cols[name]) {
        const card = make('div', `b-card is-${name}`) // "is-": .todo is the sidebar's
        card.append(make('p', '', s.task))
        if (name === 'todo') card.append(make('p', 'b-why', 'Not claimed yet'))
        else if (lead) {
          const by = make('button', 'b-by')
          by.setAttribute('aria-label', `Open ${lead.title}, on ${s.task}`)
          by.append(faceEl(lead, 24), make('span', '', lead.title))
          by.onclick = () => openAgent(lead.id)
          card.append(by)
        }
        if (name === 'review' && lead?.kind !== 'launched') card.append(make('p', 'b-why', 'Approve works for agents Kitchen launched.'))
        else if (name === 'review' && ended) card.append(make('p', 'b-why', 'This agent has ended.'))
        else if (name === 'review') {
          const b = make('button', 'btn main', 'Approve')
          b.setAttribute('aria-label', `Approve ${s.task}`)
          b.title = 'Tells the agent you approve this step'
          b.setAttribute('aria-disabled', String(guard.resting())) // not `disabled`: keyboard focus stays on it
          b.disabled = clicked.has(s.task)
          b.onclick = (e) => {
            if (guard.blocks(e)) return
            clicked.add(s.task)
            picker.focus() // a disabled button cannot hold focus
            b.disabled = true
            window.wall.approve(id, s.task)
          }
          card.append(b)
        }
        col.append(card)
      }
      board.append(col)
    }
    host.replaceChildren(board)
    if (focused !== null) ([...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === focused) ?? picker).focus()
  }
  onTaskState(draw)
  draw()
  const offs = [onAgentsChanged(draw), onLeftData(draw)]
  return () => {
    offs.forEach((f) => f())
    onTaskState(() => {})
    tasks.stop()
    guard.stop()
    picker.remove()
  }
})
