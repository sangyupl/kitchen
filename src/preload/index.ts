import { contextBridge, ipcRenderer } from 'electron'
import { Channels, type WallApi } from '../shared/types'

const on =
  <A extends unknown[]>(ch: string) =>
  (cb: (...a: A) => void): (() => void) => {
    const h = (_e: unknown, ...a: unknown[]): void => cb(...(a as A))
    ipcRenderer.on(ch, h)
    return () => void ipcRenderer.removeListener(ch, h)
  }

const wall: WallApi = {
  onAgents: on(Channels.agents),
  onEvents: on(Channels.events),
  onPtyData: on(Channels.ptyData),
  onPtyExit: on(Channels.ptyExit),
  onTodos: on(Channels.todos),
  onPlan: on(Channels.plan),
  onFocusAgent: on(Channels.focusAgent),
  onSummary: on(Channels.summary),
  onSys: on(Channels.sys),
  setVisible: (ids) => ipcRenderer.send(Channels.visible, ids),
  launch: (opts) => ipcRenderer.invoke(Channels.launch, opts),
  resume: (id) => ipcRenderer.invoke(Channels.resume, id),
  onWatched: on(Channels.watched),
  write: (id, data) => ipcRenderer.send(Channels.write, id, data),
  interrupt: (id) => ipcRenderer.send(Channels.interrupt, id),
  stop: (id) => ipcRenderer.send(Channels.stop, id),
  resize: (id, c, r) => ipcRenderer.send(Channels.resize, id, c, r),
  tick: (id, note) => ipcRenderer.send(Channels.tick, id, note),
  approve: (lead, task) => ipcRenderer.send(Channels.approve, lead, task),
  rename: (id, conversation, name) => ipcRenderer.invoke(Channels.rename, id, conversation, name),
  getSettings: () => ipcRenderer.invoke(Channels.settingsGet),
  setSettings: (patch) => ipcRenderer.invoke(Channels.settingsSet, patch),
  openDataDir: () => ipcRenderer.invoke(Channels.openDataDir),
  memorySearch: (q) => ipcRenderer.invoke(Channels.memSearch, q),
  memoryForget: (id) => ipcRenderer.invoke(Channels.memForget, id),
  memoryFiles: () => ipcRenderer.invoke(Channels.memFiles),
  getLayout: () => ipcRenderer.invoke(Channels.layoutGet),
  setLayout: (patch) => ipcRenderer.invoke(Channels.layoutSet, patch),
  onBulletin: on(Channels.bulletinChanged),
  bulletinList: () => ipcRenderer.invoke(Channels.bulletinList),
  bulletinSearch: (query) => ipcRenderer.invoke(Channels.bulletinSearch, query),
  bulletinClose: (id) => ipcRenderer.invoke(Channels.bulletinClose, id),
  bulletinCloseAll: (ids) => ipcRenderer.invoke(Channels.bulletinCloseAll, ids),
  bulletinReopen: (id) => ipcRenderer.invoke(Channels.bulletinReopen, id),
  bulletinMerge: (from, into) => ipcRenderer.invoke(Channels.bulletinMerge, from, into),
  bulletinDelete: (id) => ipcRenderer.invoke(Channels.bulletinDelete, id),
  bulletinHelp: (id) => ipcRenderer.invoke(Channels.bulletinHelp, id),
  bulletinHelpCopied: (id) => ipcRenderer.invoke(Channels.bulletinHelpCopied, id),
  requestSave: (r) => ipcRenderer.invoke(Channels.requestSave, r),
  requestBack: (id) => ipcRenderer.invoke(Channels.requestBack, id),
  requestDrop: (id) => ipcRenderer.invoke(Channels.requestDrop, id),
  onChat: on(Channels.chatChanged),
  chatView: (room, count, since) => ipcRenderer.invoke(Channels.chatView, room, count, since),
  chatSend: (agent, text) => ipcRenderer.invoke(Channels.chatSend, agent, text),
  chatTake: (message) => ipcRenderer.invoke(Channels.chatTake, message),
  onRoom: on(Channels.roomChanged),
  roomView: (count, since) => ipcRenderer.invoke(Channels.roomView, count, since),
  roomSend: (text, to) => ipcRenderer.invoke(Channels.roomSend, text, to),
  roomGo: (what) => ipcRenderer.invoke(Channels.roomGo, what),
  roomAsk: (post, ai, yes) => ipcRenderer.invoke(Channels.roomAsk, post, ai, yes),
  aisState: () => ipcRenderer.invoke(Channels.aisState),
  aisKey: (key) => ipcRenderer.invoke(Channels.aisKey, key),
  aisSignIn: (what) => ipcRenderer.invoke(Channels.aisSignIn, what),
  aisCancel: () => ipcRenderer.send(Channels.aisCancel),
  aisModels: () => ipcRenderer.invoke(Channels.aisModels),
  aisPick: (ids) => ipcRenderer.invoke(Channels.aisPick, ids),
  aisDisconnect: (what) => ipcRenderer.invoke(Channels.aisDisconnect, what),
  onTasks: on(Channels.tasksChanged),
  tasksView: () => ipcRenderer.invoke(Channels.tasksView),
  taskAdd: (folder, text) => ipcRenderer.invoke(Channels.taskAdd, folder, text),
  taskPress: (n, changed, what, text = '') => ipcRenderer.invoke(Channels.taskPress, n, changed, what, text)
}

contextBridge.exposeInMainWorld('wall', wall)
