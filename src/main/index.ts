import { app, dialog, shell, BrowserWindow, ipcMain, Menu, safeStorage, session, type OpenDialogOptions } from 'electron'
import { join, dirname } from 'path'
import icon from '../../resources/icon.png?asset'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { randomBytes, randomUUID } from 'node:crypto'
import { startHookServer, writeEndpoint, removeEndpoint } from './hooks/server'
import { Launcher, type Starting } from './pty/launcher'
import { stripVTControlCharacters } from 'node:util'
import { classify } from './agents/classify'
import { Registry } from './agents/registry'
import { loadLayout, saveLayout } from './layout'
import { loadConfig, saveConfig, globalHooksInstalled, watchRootDirs, autoMemoryDir } from './config'
import { openNames } from './names'
import { openMemory, MEMORY_FILE, type MemoryStore } from './memory/store'
import { createBulletin } from './bulletin/track'
import { watchRoots, type WatchEvent } from './watch/watcher'
import os from 'node:os'
import fs from 'node:fs'
import { Tail } from './transcript/tail'
import { parseLine } from './transcript/parse'
import { statusFromHook, EarlyStatus } from './hooks/status'
import { Channels, type Agent, type AgentEvent, type LaunchOpts, type PlanUpdate, type RequestDraft, type AgentStatus, type Summary, type SysLoad, type TaskPress } from '../shared/types'
import { routeHook } from './hooks/route'
import { slimEvent } from '../shared/slim'
import { Asked } from './asked'
import { Summarizer, buildSummaryInput, killCalls, removeCallDir, runClaude, runSummary } from './summary'
import { createHelpers, helpArgs, HELP_MS } from './bulletin/helpers'
import { createRequests } from './bulletin/requests'
import { createCook, COOK_ARGS, COOK_MS } from './bulletin/check'
import { extractPlan } from './plan/extract'
import { approvalStands, canApprove, changedPlans, chefPlans, planKey } from './plan/updates'
import { shouldNotify, notifyNeedsYou, exitStatus, inQuietHours } from './notify'
import { Delivery } from './todos/delivery'
import { Chat } from './chat'
import { Room } from './room'
import { Ais } from './ais'
import { Tasks } from './tasks'
import { CHAT_MAX, ROOM_MAX } from '../shared/user-text'
import { TODO_FILE, appendRecord, loadTodos } from './todos/store'
import { dataDir as dataDirOf } from '../shared/data-dir.mjs'
import { cpuPercent, ramPercent } from './sysload'

let win: BrowserWindow | null = null

function createWindow(): void {
  session.defaultSession.setSpellCheckerEnabled(false) // Electron would download a dictionary from Google
  const mainWindow = win = new BrowserWindow({
    width: 1400,
    height: 850,
    show: false,
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) void shell.openExternal(details.url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow.webContents.getURL()) e.preventDefault()
  })

  // Ctrl with +, - and 0 zoom, also from inside a terminal
  mainWindow.webContents.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown' || !k.control || k.alt || k.meta) return
    const step = { '+': 0.5, '=': 0.5, '-': -0.5, '0': 0 }[k.key]
    if (step === undefined) return
    e.preventDefault()
    const wc = mainWindow.webContents
    wc.setZoomLevel(step && Math.max(-3, Math.min(5, wc.getZoomLevel() + step)))
  })
  mainWindow.webContents.on('context-menu', (_e, p) => {
    const { canCut, canCopy, canPaste } = p.editFlags
    if (!p.isEditable && !p.selectionText) return
    Menu.buildFromTemplate([
      ...(p.isEditable ? [{ role: 'cut' as const, enabled: canCut }] : []),
      { role: 'copy', enabled: canCopy },
      ...(p.isEditable ? [{ role: 'paste' as const, enabled: canPaste }] : [])
    ]).popup({ window: mainWindow })
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const dataDir = dataDirOf(process.env.APPDATA ?? app.getPath('appData'))

/** One Kitchen per data folder. Electron ties its lock to userData, which a second copy shares, so it is taken on the data folder. */
function firstHere(): boolean {
  const own = app.getPath('userData')
  fs.mkdirSync(dataDir, { recursive: true })
  app.setPath('userData', fs.realpathSync.native(dataDir))
  try {
    return app.requestSingleInstanceLock()
  } finally {
    app.setPath('userData', own)
  }
}
const first = firstHere()
if (!first) app.quit()
app.on('second-instance', () => {
  if (win?.isMinimized()) win.restore()
  win?.show()
  win?.focus()
})

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  if (!first) return
  // Set app user model id for windows
  electronApp.setAppUserModelId('dev.kitchen.app')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window, { zoom: true })
  })

  startBackend().catch((e) => console.error('[backend] failed to start', e))
  // Electron's own menu is hidden, but its Ctrl+W would close Kitchen and stop its agents
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  createWindow()

})

app.on('window-all-closed', () => app.quit())

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.

const send = (ch: string, ...a: unknown[]): void => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, ...a)
}

async function startBackend(): Promise<void> {
  const token = randomBytes(32).toString('hex')
  const hooks = await startHookServer(token)
  writeEndpoint(dataDir, hooks.port, token)
  let config = loadConfig() // watch roots + free-cook profiles are read once (restart to apply); the rest is live
  const registry = new Registry({ freeCookProfiles: config.freeCookProfiles, names: openNames(join(dataDir, 'names.json')) })
  const roots = watchRootDirs(os.homedir(), config)
  const relayPath = is.dev
    ? join(app.getAppPath(), 'resources', 'hook-relay.mjs')
    : join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'hook-relay.mjs') // where asarUnpack puts it
  // dev-only seam for smoke tests: launch a harmless program instead of claude
  const devProg = process.env.KITCHEN_DEV === '1' ? process.env.KITCHEN_DEV_COMMAND : undefined
  const launcher = new Launcher({
    registry, port: hooks.port, token, relayPath, room: () => config.everyoneRoom, homeFolder: () => config.homeFolder,
    ...(devProg ? { command: devProg, baseArgs: JSON.parse(process.env.KITCHEN_DEV_ARGS ?? '[]') as string[] } : {})
  })

  // renderer pushes are batched so a busy transcript cannot flood IPC
  const pendingAgents = new Map<string, Agent>()
  const pendingEvents = new Map<string, AgentEvent[]>()
  const history = new Map<string, AgentEvent[]>() // replayed when the window (re)loads
  const tabCwd = new Map<string, string>()
  const early = new EarlyStatus()
  // plan tool calls only, kept apart from `history` so the 300-event cap cannot drop the latest plan write.
  // By conversation, and uncapped: when a step became done is read from the first write that says so.
  const planEvents = new Map<string, AgentEvent[]>()
  const lastPlan = new Map<string, string>() // head chef -> JSON last sent
  let planDirty = true
  let planDue = 0 // a quiet watched chef drops out with no event, so plans are looked at now and then too
  const prevStatus = new Map<string, AgentStatus>()
  const checkNotify = (a: Agent): void => {
    const prev = prevStatus.get(a.id)
    prevStatus.set(a.id, a.status)
    if (win && shouldNotify(prev, a.status, a, config) && !inQuietHours(config, new Date())) {
      notifyNeedsYou(a, win, a.status === 'needs-you' ? hookMsg.get(a.id) : undefined, config.flashTaskbar)
      hookMsg.delete(a.id)
    }
  }
  const hookMsg = new Map<string, string>()
  // what the summaries are built from: the owner's real prompts (a subagent's first one is its task)
  const asked = new Asked() // kept exactly as long as `history`
  const finished = (a: Agent): boolean => a.status === 'done' || a.status === 'failed'
  const summarizer = new Summarizer({
    run: runSummary,
    live: (id) => {
      const a = registry.get(id)
      return !!a && !finished(a)
    },
    input: (id) => {
      return buildSummaryInput(asked.lead(id, registry.get(id)?.kind === 'subagent'), extractPlan(planEvents.get(registry.conversation(id)) ?? [])?.steps ?? [], history.get(id) ?? [])
    },
    emit: (id, s) => send(Channels.summary, id, s)
  })
  const syncSummaries = (): void => {
    const on = config.summaries && !win?.isMinimized()
    summarizer.setEnabled(on)
    if (!on) killCalls('summary')
  }
  win?.on('minimize', syncSummaries)
  win?.on('restore', syncSummaries)
  const summaryTimer = setInterval(() => summarizer.tick(), 1000)
  // whole-computer load for the status bar; nothing is sampled while the window is minimized
  let cpuPrev: os.CpuInfo[] | undefined
  const sysTimer = setInterval(() => {
    if (win?.isMinimized()) return void (cpuPrev = undefined)
    const cpus = os.cpus()
    if (cpuPrev) send(Channels.sys, { cpu: Math.round(cpuPercent(cpuPrev, cpus)), ram: Math.round(ramPercent(os.totalmem(), os.freemem())) } satisfies SysLoad)
    cpuPrev = cpus
  }, 2000)
  const stopped = new Set<string>() // sessions the user stopped; their exit is not a failure
  const queueAgent = (a: Agent): void => {
    pendingAgents.set(a.id, { ...a })
    planDirty = true
  }
  let bulletinDirty = false
  const bulletin = createBulletin({ file: join(dataDir, 'bulletin.db'), registry, owns: (id) => launcher.owns(id), onChange: () => (bulletinDirty = true) })
  const cook = createCook({
    bulletin,
    run: (input) => runClaude(input, COOK_ARGS, COOK_MS, 'cook'),
    stopCalls: () => killCalls('cook'),
    helping: (session) => helpers.busy(session),
    since: () => (config.bulletinCook ? config.bulletinCookSince : undefined),
    onChange: () => (bulletinDirty = true),
    chef: { send: (key, m) => delivery.send(key, m), draft: (id) => delivery.draft(id), held: (id) => delivery.isHeld(id), chatting: (id) => chat.onWay(id) }
  })
  const helpers = createHelpers({
    bulletin,
    run: (input, folder) => runClaude(input, helpArgs(folder), HELP_MS, 'helper'),
    auto: () => config.helpers,
    home: os.homedir(),
    chef: { send: (key, m) => delivery.send(key, m), draft: (id) => delivery.draft(id), held: (id) => delivery.isHeld(id) },
    onChange: () => (bulletinDirty = true)
  })
  const requests = createRequests({
    bulletin,
    registry,
    chef: { send: (key, m) => delivery.send(key, m), draft: (id) => delivery.draft(id), isHeld: (id) => delivery.isHeld(id) },
    launch: (o) => launcher.launch(o).sessionId,
    home: os.homedir(),
    onChange: () => (bulletinDirty = true)
  })
  const bulletinTimer = setInterval(() => (bulletin.tick(), helpers.tick(), void cook.tick(), requests.tick(), room.tick(), tasks.tick()), 1000)
  registry.on('agent-added', (a: Agent) => {
    bulletin.status(a)
    const s = early.take(a.id)
    if (s) registry.setStatus(a.id, s) // emits agent-updated; queued below
    queueAgent(a)
    checkNotify(a)
  })
  registry.on('agent-updated', (a: Agent) => {
    bulletin.status(a)
    queueAgent(a)
    checkNotify(a)
    if (finished(a)) summarizer.forget(a.id)
  })
  registry.on('events', (id: string, evs: AgentEvent[], session: string) => {
    bulletin.events(id, evs, session)
    delivery.read(id, evs)
    const slim = evs.map(slimEvent)
    pendingEvents.set(id, [...(pendingEvents.get(id) ?? []), ...slim].slice(-300))
    history.set(id, [...(history.get(id) ?? []), ...slim].slice(-300))
    const pe = evs.filter((e) => e.kind === 'tool_use' && (e.name === 'TodoWrite' || e.name.endsWith('work_state_write')))
    const key = planKey(id, session)
    if (pe.length) (planEvents.set(key, [...(planEvents.get(key) ?? []), ...pe]), (planDirty = true))
    const cur = registry.get(id)
    if (cur && !finished(cur)) summarizer.noteActivity(id)
    asked.note(id, evs)
    const tab = registry.get(id)?.tab
    for (const e of evs) if (e.kind === 'meta' && e.cwd && tab && !tabCwd.has(tab)) tabCwd.set(tab, e.cwd)
  })
  // /clear or /resume in a launched pane: its log and plan now describe the new conversation
  registry.on('adopted', (id: string, launchId: string) => {
    const v = history.get(id)
    if (v) history.set(launchId, v)
    else history.delete(launchId)
    if (!registry.get(id)) history.delete(id) // dropped, never announced
    // nothing from before a /clear is summarized or shown: the old answer is thrown away
    asked.adopt(id, launchId, !registry.get(id))
    summarizer.forget(launchId)
    send(Channels.summary, launchId, { doing: '', now: '', next: '' } satisfies Summary) // the pane forgets the old conversation
    pendingEvents.set(launchId, history.get(launchId) ?? []) // and is told the new one
    if (history.get(launchId)?.length) summarizer.noteActivity(launchId)
    planDirty = true
  })
  const planUpdates = (all: boolean): PlanUpdate[] => {
    if (all) lastPlan.clear()
    return changedPlans(lastPlan, chefPlans(registry.all(), planEvents, (id) => registry.conversation(id)))
  }
  const flush = setInterval(() => {
    if (win?.webContents.isLoading()) return // the page is sent everything once it has loaded
    if (planDirty || Date.now() >= planDue) {
      planDirty = false
      planDue = Date.now() + 5000
      const u = planUpdates(false)
      if (u.length) send(Channels.plan, u)
    }
    if (pendingAgents.size) send(Channels.agents, [...pendingAgents.values()])
    if (pendingEvents.size) send(Channels.events, [...pendingEvents].map(([id, events]) => ({ id, events })))
    if (bulletinDirty) send(Channels.bulletinChanged)
    bulletinDirty = false
    if (chat.changed()) send(Channels.chatChanged)
    if (room.changed()) send(Channels.roomChanged)
    if (tasks.changed()) send(Channels.tasksChanged)
    pendingAgents.clear()
    pendingEvents.clear()
  }, 100)
  // owner to-dos: tail the shared file (Claude sessions append via bin/todo.mjs), fold, push on change
  fs.mkdirSync(dirname(TODO_FILE), { recursive: true })
  const todoLines: string[] = []
  const todoTail = new Tail(TODO_FILE, 'start')
  let lastTodos = ''
  let lastSize = 0
  const pushTodos = (force = false): void => {
    const list = delivery.todos()
    const key = JSON.stringify(list)
    if (!force && key === lastTodos) return
    lastTodos = key
    send(Channels.todos, list)
  }
  const pollTodos = (): void => {
    try {
      const size = fs.statSync(TODO_FILE).size
      if (size < lastSize) todoLines.length = 0 // file truncated: Tail restarts from 0
      lastSize = size
    } catch {
      /* no file yet */
    }
    const fresh = todoTail.read()
    if (fresh.length) todoLines.push(...fresh)
  }
  const delivery = new Delivery({
    registry,
    write: (id, t) => launcher.write(id, t),
    owns: (id) => launcher.owns(id),
    cols: (id) => launcher.cols(id),
    approvalStands: (t, a) => approvalStands(t, registry.conversation(a.id), planEvents.get(registry.conversation(a.id))),
    append: (r) => (appendRecord(r), pollTodos()),
    load: () => loadTodos(todoLines),
    onChange: () => pushTodos()
  })
  const chat = new Chat({ registry, delivery, file: join(dataDir, 'chat-not-sent.json') })
  const ais = new Ais({ file: join(dataDir, 'ais.json'), crypt: safeStorage, open: (url) => void shell.openExternal(url), onChange: () => room.tick() })
  const room: Room = new Room({ file: join(dataDir, 'room.db'), registry, chat, delivery, ais, owns: (id) => launcher.owns(id), tasks: (...a) => tasks.answer(...a), limit: () => config.roomWakes, on: () => config.everyoneRoom })
  const tasks = new Tasks({ room, registry, chat, owns: (id) => launcher.owns(id) })
  hooks.answer('/room', async ({ tool, call }) => {
    const { text, sent } = await room.ask(tool, call)
    return { body: { text, room: 1 }, sent }
  })
  hooks.answer('/bell', ({ session, free }) => ({ body: { wake: room.bell(session, free) } }))
  // a queued message can become sendable without a hook (a cook finished or went quiet)
  const todoTimer = setInterval(() => (pollTodos(), delivery.resolve(), pushTodos()), 500)
  pollTodos()
  const snapshot = (): void => {
    pushTodos(true)
    send(Channels.agents, registry.all())
    send(Channels.events, [...history].map(([id, events]) => ({ id, events })))
    const u = planUpdates(true)
    if (u.length) send(Channels.plan, u)
    pendingEvents.clear() // all of them are in what was just sent
  }
  syncSummaries()
  win?.webContents.on('did-finish-load', snapshot)
  if (win && !win.webContents.isLoading()) snapshot()

  // watcher -> tails -> parse -> registry
  const tails = new Map<string, Tail>()
  const handle = (e: WatchEvent): void => {
    try {
      handleOne(e)
    } catch (err) {
      console.error('[watch] failed on', e.path, err)
    }
  }
  const handleOne = (e: WatchEvent): void => {
    const jsonl = e.type === 'subagent-meta' ? e.path.replace(/\.meta\.json$/, '.jsonl') : e.path
    let meta: object | undefined
    if (e.type === 'subagent-meta') {
      try {
        meta = JSON.parse(fs.readFileSync(e.path, 'utf8'))
      } catch {
        return // half-written; the next change event retries
      }
    }
    if (!fs.existsSync(jsonl) && !meta) return
    let tail = tails.get(jsonl)
    if (!tail) tails.set(jsonl, (tail = new Tail(jsonl, 'start')))
    const lines = tail.read()
    registry.upsertFromWatch(e, lines.flatMap(parseLine), meta)
    chat.read(e, lines)
    room.read(e, lines)
  }
  const stopWatch = watchRoots(roots, handle)

  hooks.on((raw) => {
    if (raw.launchId && launcher.owns(raw.launchId)) {
      if (registry.conversation(raw.launchId) !== raw.sessionId) planDirty = true // the pane's plan is another one now
      delivery.moved(raw.launchId, raw.sessionId)
      registry.adopt(raw.sessionId, raw.launchId) // every time: a /resume back counts too
      // told every time: a /resume back to an earlier conversation is no news to the registry
      bulletin.adopted(raw.sessionId, raw.launchId)
    }
    const h = routeHook(raw, (id) => launcher.owns(id))
    const up = !!raw.launchId && launcher.heard(raw.launchId)
    let s = statusFromHook(h)
    if (!s) return
    if (up && h.event === 'SessionStart') s = 'idle' // a continued session waits at its prompt
    if (s === 'needs-you' && typeof h.message === 'string') hookMsg.set(h.sessionId, h.message)
    else hookMsg.delete(h.sessionId)
    const known = registry.get(h.sessionId)
    if (known) {
      if (!registry.hookStatus(h.sessionId, s, h.event)) return // a question is still open: its to-do stays too
    } else early.record(h.sessionId, s)
    registry.fresh(h.sessionId, h.event === 'SessionStart' && h.source === 'clear')
    delivery.onHook(h)
  })
  registry.on('asked-again', (a: Agent) => (prevStatus.delete(a.id), checkNotify(a))) // a second question notifies as well
  registry.on('commands', (id: string, evs: AgentEvent[]) => delivery.read(id, evs))
  registry.on('resumed', (id: string) => delivery.answered(id))
  launcher.on('data', (id: string, d: string) => send(Channels.ptyData, id, d))
  launcher.on('exit', (id: string, code: number, early?: Starting) => {
    const byOwner = stopped.delete(id)
    // Continue here failed: the session is watched again, and its panel says why
    if (early && code !== 0 && !byOwner) {
      early.undo()
      const last = stripVTControlCharacters(early.out).split(/[\r\n]+/).map((t) => t.trim()).filter(Boolean).at(-1)
      send(Channels.watched, { ...registry.get(id)! }, 'Claude Code closed before the session started' + (last ? `: ${last.slice(0, 200)}` : '.'))
      delivery.resolve()
      return
    }
    registry.setStatus(id, exitStatus(code, byOwner))
    if (registry.markExited(id)) {
      bulletin.adopted(registry.conversation(id), id) // a /clear with nothing after it takes the agent back to its own
      send(Channels.watched, { ...registry.get(id)! }, '')
    } else send(Channels.ptyExit, id, code)
    delivery.resolve()
    requests.exited(id)
  })

  ipcMain.handle(Channels.launch, async (_e, o: LaunchOpts) => {
    let tab = o.tab
    let cwd = o.cwd ?? (o.tab ? tabCwd.get(o.tab) : undefined)
    if (!cwd || !fs.existsSync(cwd)) { // none known, or it was renamed or deleted
      const options: OpenDialogOptions = { title: 'Choose the project’s folder', buttonLabel: 'Start here', defaultPath: os.homedir(), properties: ['openDirectory'] }
      cwd = (await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))).filePaths[0]
      if (!cwd) return null // cancelled
      tab = classify({ cwd }, { launched: true, home: os.homedir() })
    }
    return { id: launcher.launch({ cwd, tab, name: o.name }).sessionId, tab: tab ?? 'home' }
  })
  ipcMain.handle(Channels.resume, (_e, id: unknown) => {
    if (typeof id !== 'string') throw new Error('bad id')
    if (launcher.resume(id)) delivery.hold(id)
    return { ...registry.get(id)! }
  })
  ipcMain.on(Channels.write, (_e, id: unknown, d: unknown) => {
    if (typeof id === 'string' && typeof d === 'string') delivery.keys(id, d)
  })
  ipcMain.on(Channels.interrupt, (_e, id: unknown) => {
    if (typeof id === 'string') delivery.keys(id, '\x1b')
  })
  ipcMain.on(Channels.stop, (_e, id: unknown) => {
    if (typeof id === 'string') (stopped.add(id), launcher.stop(id))
  })
  ipcMain.on(Channels.resize, (_e, id: unknown, c: unknown, r: unknown) => {
    const size = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0
    if (typeof id === 'string' && size(c) && size(r)) launcher.resize(id, c, r)
  })
  ipcMain.on(Channels.tick, (_e, id: string, note?: string) => {
    if (typeof id === 'string') delivery.tick(id, typeof note === 'string' ? note : undefined)
  })

  ipcMain.on(Channels.approve, (_e, lead: unknown, task: unknown) => {
    if (typeof lead !== 'string' || typeof task !== 'string') return
    const session = registry.conversation(lead)
    if (!canApprove(registry.get(lead), session, planEvents.get(session), task, delivery.todos())) return
    const id = randomUUID()
    appendRecord({ op: 'add', id, text: task, sessionId: lead, conversation: session, created: Date.now(), approval: true })
    pollTodos()
    delivery.tick(id)
  })
  ipcMain.handle(Channels.rename, (_e, id: unknown, conversation: unknown, name: unknown) => typeof id === 'string' && registry.rename(id, conversation, name))
  ipcMain.handle(Channels.settingsGet, () => ({
    config,
    info: {
      version: app.getVersion(),
      dataDir,
      globalHooks: globalHooksInstalled(join(os.homedir(), '.claude', 'settings.json'))
    }
  }))
  ipcMain.on(Channels.visible, (_e, ids: unknown) => summarizer.setVisible(ids as string[]))
  ipcMain.handle(Channels.settingsSet, (_e, patch: unknown) => ((config = saveConfig(patch)), syncSummaries(), cook.sync(), config))
  ipcMain.handle(Channels.layoutGet, () => loadLayout())
  ipcMain.handle(Channels.layoutSet, (_e, patch: unknown) => saveLayout(patch))
  let mem: MemoryStore | undefined // opened on the first memory call
  const store = (): MemoryStore => (mem ??= openMemory(MEMORY_FILE))
  ipcMain.handle(Channels.memSearch, (_e, q: unknown) => {
    const { query, namespace } = (q ?? {}) as { query?: unknown; namespace?: unknown }
    if (typeof query !== 'string' || query.length > 200) throw new Error('bad query')
    if (namespace !== undefined && (typeof namespace !== 'string' || namespace.length > 64)) throw new Error('bad namespace')
    return store().search({ query, namespace })
  })
  ipcMain.handle(Channels.memForget, (_e, id: unknown) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) throw new Error('bad id')
    store().forget(id)
  })
  // Read-only, off by default, setting re-checked each call: only .md files directly in the folder, nothing leaves this process.
  ipcMain.handle(Channels.memFiles, () => {
    if (!config.showAutoMemory) return null
    const dir = autoMemoryDir(os.homedir())
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isFile() && d.name.endsWith('.md'))
        .map((d) => d.name)
        .sort()
        .map((name) => {
          const text = fs.readFileSync(join(dir, name), 'utf8')
          return { name, text: text.length > 200_000 ? text.slice(0, 200_000) + ' …(cut)' : text }
        })
    } catch {
      return []
    }
  })
  const issueId = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) throw new Error('bad id')
    return v
  }
  ipcMain.handle(Channels.bulletinList, () => requests.list(helpers.list(cook.list(bulletin.list()))))
  ipcMain.handle(Channels.bulletinSearch, (_e, q: unknown) => {
    if (typeof q !== 'string' || q.length > 200) throw new Error('bad query')
    return cook.list(bulletin.search(q))
  })
  ipcMain.handle(Channels.bulletinClose, (_e, id: unknown) => bulletin.close(issueId(id)))
  ipcMain.handle(Channels.bulletinCloseAll, (_e, ids: unknown) => {
    if (!Array.isArray(ids)) throw new Error('bad ids')
    return cook.closePlain(ids.map(issueId))
  })
  ipcMain.handle(Channels.bulletinReopen, (_e, id: unknown) => bulletin.reopen(issueId(id)))
  ipcMain.handle(Channels.bulletinMerge, (_e, from: unknown, into: unknown) => bulletin.merge(issueId(from), issueId(into)))
  ipcMain.handle(Channels.bulletinDelete, (_e, id: unknown) => bulletin.remove(issueId(id)))
  ipcMain.handle(Channels.bulletinHelp, (_e, id: unknown) => helpers.help(issueId(id)))
  ipcMain.handle(Channels.bulletinHelpCopied, (_e, id: unknown) => helpers.copied(issueId(id)))
  ipcMain.handle(Channels.requestSave, (_e, r: unknown) => requests.save(r as RequestDraft))
  ipcMain.handle(Channels.requestBack, (_e, id: unknown) => requests.back(issueId(id)))
  ipcMain.handle(Channels.requestDrop, (_e, id: unknown) => requests.drop(issueId(id)))
  ipcMain.handle(Channels.chatView, (_e, room: unknown, count: unknown, since: unknown) =>
    chat.view(typeof room === 'string' ? room : undefined, typeof count === 'number' ? count : 0, typeof since === 'string' ? since : undefined)
  )
  ipcMain.handle(Channels.chatSend, (_e, id: unknown, text: unknown) => {
    if (typeof id !== 'string' || typeof text !== 'string' || !text.trim() || text.length > CHAT_MAX) throw new Error('bad message')
    return chat.send(id, text.trim())
  })
  ipcMain.handle(Channels.chatTake, (_e, id: unknown) => (typeof id === 'string' ? chat.take(id) : undefined))
  ipcMain.handle(Channels.roomView, (_e, count: unknown, since: unknown) => room.view(typeof count === 'number' ? count : 0, typeof since === 'number' ? since : undefined))
  ipcMain.handle(Channels.roomSend, (_e, text: unknown, to: unknown) => {
    if (typeof text !== 'string' || !text.trim() || Array.from(text.trim()).length > ROOM_MAX) throw new Error('bad message')
    if (to !== 'everyone' && !(Array.isArray(to) && to.length <= 100 && to.every((x) => typeof x === 'string'))) throw new Error('bad names')
    return room.post(text.trim(), to)
  })
  ipcMain.handle(Channels.roomGo, (_e, what: unknown) => (what === 'continue' || what === 'end') && room.go(what))
  ipcMain.handle(Channels.roomAsk, (_e, post: unknown, ai: unknown, yes: unknown) => typeof post === 'number' && typeof ai === 'string' && typeof yes === 'boolean' && room.allow(post, ai, yes))
  ipcMain.handle(Channels.aisState, () => ais.state())
  ipcMain.handle(Channels.aisKey, (_e, key: unknown) => ais.key(typeof key === 'string' ? key.trim() : ''))
  ipcMain.handle(Channels.aisSignIn, (_e, what: unknown) => (what === 'openai' ? ais.signInChatGpt() : ais.signIn()))
  ipcMain.on(Channels.aisCancel, () => ais.cancel())
  ipcMain.handle(Channels.aisModels, () => ais.models())
  ipcMain.handle(Channels.aisPick, (_e, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) throw new Error('bad ids')
    ais.pick(ids)
    return ais.state()
  })
  ipcMain.handle(Channels.aisDisconnect, (_e, what: unknown) => {
    if (what === 'google' || what === 'openai' || what === 'openrouter') ais.disconnect(what)
    return ais.state()
  })
  ipcMain.handle(Channels.tasksView, () => tasks.view())
  ipcMain.handle(Channels.taskAdd, (_e, folder: unknown, text: unknown) => {
    if (typeof folder !== 'string' || typeof text !== 'string') throw new Error('bad task')
    return tasks.add(folder, text)
  })
  ipcMain.handle(Channels.taskPress, (_e, n: unknown, changed: unknown, what: unknown, text: unknown) => {
    if (typeof n !== 'number' || typeof changed !== 'number' || !['edit', 'delete', 'take', 'done', 'back'].includes(what as string) || typeof text !== 'string') throw new Error('bad press')
    return tasks.press(n, changed, what as TaskPress, text)
  })
  ipcMain.handle(Channels.openDataDir, async () => {
    await shell.openPath(dataDir)
  })

  let giveUp = 0 // set by the first quit request: when to stop waiting for the panes
  app.on('will-quit', (e) => {
    if (!giveUp) {
      giveUp = Date.now() + 5000
      clearInterval(flush)
      clearInterval(todoTimer)
      clearInterval(summaryTimer)
      clearInterval(sysTimer)
      clearInterval(bulletinTimer)
      cook.stop() // before the file closes
      helpers.stop()
      bulletin.quit() // the panes are about to be stopped
      bulletin.dispose()
      summarizer.setEnabled(false)
      killCalls()
      removeCallDir()
      delivery.shutdown()
      ais.cancel()
      room.close()
      stopWatch()
      launcher.removeAllListeners('exit') // app is quitting: no exit toasts
      launcher.stopAll()
      removeEndpoint(dataDir, token)
      hooks.close()
      mem?.close()
      app.releaseSingleInstanceLock() // all files are closed: a new start need not wait for the panes
    }
    if (launcher.running && Date.now() < giveUp) {
      e.preventDefault()
      setTimeout(() => app.quit(), 25)
      return
    }
    // node-pty aborts the process if a pane's exit reaches it while Electron is tearing down, and its
    // exit event cannot say that none is still to come. So after any pane, end without a teardown.
    if (launcher.started) process.kill(process.pid)
  })

  if (process.env.KITCHEN_DEV === '1' && process.env.KITCHEN_DEV_CWD) {
    // dev-only manual check: launch one session in a chosen folder
    launcher.launch({ cwd: process.env.KITCHEN_DEV_CWD })
  }
}
