import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { closeNote, closeSettings, initSettings } from './settings'
import { showPlans, showTodos } from './left-column'
import { upsertAgents, openAgent, addEvents, feedPty, onPtyExit, onWatched, newAgent, render, setSummary, showSys } from './panels'
import { icon } from './icons'
import { initLayout } from './splits'
import './map'
import { heldKey } from './approve-guard'
import './graph-view'
import './kitchen-view'
import './bulletin-view'
import './chat-view'
import './board-view'
import './memory-view'

document.addEventListener('keydown', heldKey, true)
window.wall.onAgents(upsertAgents)
window.wall.onEvents(addEvents)
window.wall.onPtyData(feedPty)
window.wall.onPtyExit(onPtyExit)
window.wall.onWatched(onWatched)
window.wall.onPlan(showPlans)
window.wall.onFocusAgent((id) => {
  closeNote()
  closeSettings() // or the owner's keys would go to the agent behind it
  openAgent(id)
})
window.wall.onSummary(setSummary)
window.wall.onSys(showSys)
window.wall.onTodos(showTodos)
const na = document.getElementById('new-agent')!
na.onclick = () => void newAgent()
na.append(icon('plus'), 'New agent')
document.getElementById('settings')!.append(icon('gear'))
initSettings(render)
render()
void initLayout().then(render) // saved sizes: restore, then lay out again
