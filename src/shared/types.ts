export type AgentKind = 'launched' | 'outside' | 'subagent' | 'freecook'
export type AgentStatus = 'running' | 'idle' | 'needs-you' | 'done' | 'failed'
export interface Agent {
  id: string // sessionId, or `${sessionId}/agent-<id>` for subagents
  kind: AgentKind
  steerable: boolean
  parentId?: string
  title: string
  model?: string
  tab: string // tab key (project folder) or 'Background'
  status: AgentStatus
  filePath: string
  lastActivity: number
  fresh?: true // new or cleared: it waits for its first message, though its status is running
  startedAt?: number // ms; launch time for a launched pane, else its first transcript record
  conversation?: string // head chefs only: the conversation it holds now, which its name goes by
  cwd?: string // head chefs only: the folder it works in
}
export type AgentEvent =
  // origin and meta (isMeta) are set on user turns only
  | { kind: 'text'; role: 'user' | 'assistant'; text: string; ts: number; origin?: string; meta?: boolean; queued?: true } // queued: typed into a running turn
  | { kind: 'tool_use'; id: string; name: string; input: unknown; ts: number }
  | { kind: 'tool_result'; toolUseId: string; text: string; isError: boolean; ts: number }
  | {
      kind: 'usage'
      model: string
      input: number
      output: number
      cacheWrite: number
      cacheRead: number
      ts: number
    }
  | { kind: 'meta'; cwd?: string; entrypoint?: string; sessionId?: string; ts: number }
  | { kind: 'turn_end'; ts: number } // read by the registry only, never passed on
  | { kind: 'command'; ts: number } // a slash command is over and its menu closed; registry only too
  | { kind: 'name'; by: 'rename' | 'claude'; name: string; ts: number } // a session's title line; registry only too
/** Needs you is never saved: the page lays needsYou() over the notes. */
export type BulletinState = 'working' | 'problem' | 'stopped' | 'closed'
export type CookAnswer = 'finished' | 'answered' | 'not finished' | 'waiting' | 'cannot tell' | 'not checked'
/**
 * A helper for a problem. none = none yet; copy = its advice is for the owner to hand over; missed = not sent, the chef went on;
 * soon, draft, held = about to be typed, see `back`; sent = typed or copied; back = the problem is still there after that.
 */
export interface BulletinHelp {
  at: 'none' | 'working' | 'soon' | 'draft' | 'held' | 'copy' | 'missed' | 'sent' | 'failed' | 'back'
  command: string // what kept failing; '' = the session crashed, or it is not known
  times: number
  face: number
  cause: string
  fix: string
  why?: string // none: why the button would not start one; '' = it would. failed: why the call failed
  sent?: 'typed' | 'copied' // how the chef got the advice; undefined = not
  unread?: true // typed, but its chef has not taken it yet
  text?: string // what Copy the advice copies
}
export interface BulletinIssue {
  id: number
  session: string // the transcript's own session id
  agent?: string // the live agent of that conversation; missing = none right now
  project: string
  state: BulletinState
  ended: boolean // the session is gone ("Session ended")
  created: number
  closed?: number
  messages: { time: number; text: string }[] // oldest first
  checking?: 'soon' | 'now' // the cook has not looked yet / is looking
  verdict?: { answer: CookAnswer; why: string } // the cook's word since the owner last wrote; `why` is the sentence to show
  closedBy?: 'cook' | 'owner' // closed notes only
  help?: BulletinHelp // a problem only
  back?: { n: number; at: 'soon' | 'draft' | 'held' | 'sent' | 'owner' } // "not finished" goes back to its chef for the n-th time: about to, waiting for unsent text or for the owner's first message there, gone, or the owner's now
}
/** What the owner wrote on the Bulletin, until a chef has read it: then it is an ordinary note. */
export interface BulletinRequest {
  id: number
  project: string
  folder: string
  text: string
  created: number
  state: 'kept' | 'queued' | 'typed' | 'starting' | 'copied' // starting = the first prompt of a new chef; typed, starting and copied wait to be seen in the chef's log
  agent: string // who gets it; '' = nobody chosen
  why: string // kept: why it was not sent; '' = the owner kept it
  wait?: 'held' | 'draft' // queued: the chef is free, but see Todo
}
/** `agent`: the chef it goes to, or was copied for. */
export interface RequestDraft { id?: number; text: string; folder: string; how: 'keep' | 'send' | 'new' | 'copied'; agent?: string }
/** `cook`: checks made and notes the cook closed, today. `places`: the folders a new request can be for. */
export interface BulletinList { available: boolean; issues: BulletinIssue[]; cook?: { checks: number; closed: number }; helpers?: { today: number; working: { face: number; command: string }[] }; waiting?: Record<string, 'held' | 'draft'>; requests?: BulletinRequest[]; places?: { folder: string; project: string }[] }
/** One line each for the pane's summary strip; '' = not known. */
export interface Summary { doing: string; now: string; next: string }
/** Whole-computer load, whole percent. */
export interface SysLoad { cpu: number; ram: number }
export interface PlanStep {
  list: string
  task: string
  status: 'todo' | 'doing' | 'done' | 'dropped'
  doneAt?: number // when it became done; writing it again while done keeps the time
}
export interface PlanUpdate {
  lead: string // session id of the head chef whose plan this is
  session: string // the conversation that chef holds now: a pane gets a new one with /clear and /resume
  tab: string
  plan: { list: string; steps: PlanStep[] } | null // null = the chef is gone
}
export interface Todo {
  id: string
  text: string
  sessionId?: string
  created: number
  source: 'claude' | 'permission' | 'question' | 'approval'
  conversation?: string // approvals: the conversation whose step was approved
  done?: boolean
  doneAt?: number
  note?: string
  delivery?: 'queued' | 'delivered' | 'not-delivered'
  held?: boolean // queued: a continued session, nothing is typed there before the owner's first message
  draft?: boolean // queued: the chef is free, but the owner may have unsent text in its terminal
}

/** What a text for a chef waits for: the end of its turn, the owner's answer to its question, its helpers, unsent text in its terminal, or a first prompt after Continue here. */
export type ChatWait = 'busy' | 'question' | 'helper' | 'draft' | 'start'
export interface ChatRoom {
  id: string
  members: { id: string; name: string }[] // one = the owner's own with that chef. id: an agent's, or Kitchen's mark for one it does not know
  last: number // time of the newest message
  total: number
  quick?: { messages: number; time: string } // a long back-and-forth: so many in the last `time`
  unsent?: true // a message of the owner was not sent
}
export interface ChatMessage {
  id: string
  at: number
  from?: string // a member's id; missing = the owner
  text: string
  // agents: sent = not known whether it was read, unread = its receiver has not read it. The owner's: waiting = not typed yet, sent = typed, not seen in the session file yet, then what the turn does
  state?: 'waiting' | 'sent' | 'unread' | 'refused' | 'failed' | 'working' | 'stopped' | 'error' | 'silent' // missing = delivered
}
export interface ChatState {
  rooms: ChatRoom[]
  reach: Record<string, ChatWait | 'now'> // the chefs Kitchen can type to
  room?: string // the one asked for: its id can change once Kitchen learns who a name is
  messages: ChatMessage[] // its newest
}

/** What became of naming a chef: due = will be woken, read = it looked before the wake, limit = over the day's number, gone = not woken.
 * Of naming an AI: ask = a chef's question waits for the owner, typed = sent, read = answered, failed, limit, gone = not sent. */
export type RoomNamed = 'due' | 'typed' | 'woken' | 'read' | 'limit' | 'paused' | 'gone' | 'ask' | 'failed'
export interface RoomMessage {
  n: number
  at: number
  from?: { id: string; handle: string; name: string; folder: string; helper?: true } // missing = the owner. id: also an AI's (shared/ais.ts). helper: written by a helper of this chef
  text: string
  named: { name: string; handle: string; state: RoomNamed; ai?: true; why?: string }[] // why: an AI's answer failed
}
/** A chef wants to ask an AI: nothing is sent before the owner has seen the whole text and pressed Send. */
export interface RoomAsk { post: number; ai: string; name: string; from: string; text: string }
export interface RoomMember { id: string; handle: string; name: string; folder: string; reach: ChatWait | 'now'; along?: string[] } // along: an AI's; the other AIs whose conversation goes along with a question
/** The Everyone room. */
export interface RoomState {
  off?: true // switched off in Settings: stored messages are shown, nothing is written
  messages: RoomMessage[] // its newest, oldest first
  total: number
  members: RoomMember[] // the chefs that can be woken now, and the connected AIs
  asks: RoomAsk[]
  pause: '' | 'asked' | 'ended' // agents wrote 6 times without the owner / the owner ended it
  today: number // chefs named by agents today that count toward `limit`
  limit: number
  error?: string // the room cannot be opened
}

export type AiCompany = 'google' | 'openai' | 'openrouter'
export interface AiModel { id: string; name: string }
/** Which companies are connected. saves: this computer can keep a key safely. signing: waiting for the browser there. said: why the last ChatGPT sign-in failed, or ''. picked: the models of OpenRouter in the room. */
export interface AisState { saves: boolean; google: boolean; openai: boolean; openrouter: boolean; signing?: 'openai' | 'openrouter'; said: string; picked: string[] }

export interface SharedTask {
  n: number
  text: string
  state: 'todo' | 'doing' | 'review' | 'done'
  changed: number // of this version of it; a press counts only for the version it was shown with
  by?: string // the agent that added it; missing = the owner
  agent?: { id: string; name: string } // who has it, or had it last
  note?: { by: string; text: string } // by: 'owner', 'kitchen', or an agent's handle and name
}
/** The shared tasks of one project folder. */
export interface TaskList { folder: string; name: string; home?: true; tasks: SharedTask[] }
export interface TaskLists { lists: TaskList[]; error?: string }
/** take = from the agent that has it; back = from review to To do. */
export type TaskPress = 'edit' | 'delete' | 'take' | 'done' | 'back'

export interface KitchenConfig {
  // Absolute paths to extra Claude Code config dirs (CLAUDE_CONFIG_DIR) that run "free cook" sessions.
  freeCookProfiles: string[]
  theme: 'black' | 'grey'
  accent: string // #rrggbb
  uiFont: string
  uiFontSize: number // 12-16
  paneFontSize: number // 11-18
  density: 'comfortable' | 'compact'
  maxPanes: number // 2-16
  notifyNeedsYou: boolean
  flashTaskbar: boolean
  notifyBackgroundFail: boolean
  summaries: boolean // Claude Haiku writes the pane summaries
  everyoneRoom: boolean // the agents of all projects and the owner can write in one room
  bulletinCook: boolean // Claude Opus checks finished work and closes notes
  bulletinCookSince: number // when it was turned on (ms); set by saveConfig, only later stops are checked
  helpers: boolean // helpers start by themselves on a problem; off unless the owner turns it on
  homeFolder: string // absolute folder that agents of the home folder work in; empty = the home folder itself
  roomWakes: number // 0-50: how often agents may wake each other in the Everyone room in a day
  quietHours: boolean
  quietFrom: string // HH:MM
  quietTo: string // HH:MM
  showAutoMemory: boolean // list the files in the Claude auto-memory folder (read-only, off by default)
}
// Pane/sidebar sizes. grid fractions are per pane count (key = "3"), so they survive panes coming and going.
export interface Layout {
  sidebar?: number // px
  panels?: number // px; the width of the open agent panels
  secs: { todos?: number } // px; agents takes the rest
  grid: Record<string, { cols: number[]; rows: number[] }> // each array sums to 1
  screen?: 'kitchen' | 'bulletin' | 'chat' | 'board' | 'memory' // the last tab; missing = kitchen
  mode?: 'scene' | 'graph' // inside Kitchen; missing = scene
}
export interface LayoutPatch {
  sidebar?: number | null // null = back to default
  panels?: number | null
  secs?: { todos?: number | null }
  grid?: Record<string, { cols: number[]; rows: number[] } | null>
  screen?: Layout['screen']
  mode?: Layout['mode']
}
export interface SettingsState {
  config: KitchenConfig
  info: { version: string; dataDir: string; globalHooks: boolean }
}

export const Channels = {
  agents: 'wall:agents', // main -> renderer: Agent[] (upserts)
  events: 'wall:events', // main -> renderer: { id, events }[]
  ptyData: 'wall:pty-data', // main -> renderer: (id, data)
  ptyExit: 'wall:pty-exit', // main -> renderer: (id, code)
  todos: 'wall:todos', // main -> renderer: Todo[] (not wired yet)
  plan: 'wall:plan', // main -> renderer: PlanUpdate[] (changed head chefs only)
  focusAgent: 'wall:focus-agent', // main -> renderer: agent id (notification clicked)
  launch: 'wall:launch', // invoke -> sessionId
  resume: 'wall:resume', // invoke (id) -> Agent: Continue here
  watched: 'wall:watched', // main -> renderer: (Agent, why) a continued pane ended; why = it failed to start
  write: 'wall:write',
  interrupt: 'wall:interrupt',
  stop: 'wall:stop',
  resize: 'wall:resize',
  tick: 'wall:tick',
  approve: 'wall:approve',
  rename: 'wall:rename', // invoke (id, conversation, name) -> boolean; an empty name goes back to Claude's
  settingsGet: 'wall:settings-get', // invoke -> SettingsState
  settingsSet: 'wall:settings-set', // invoke (patch) -> KitchenConfig (validated, saved)
  openDataDir: 'wall:open-data-dir',
  memSearch: 'wall:mem-search', // invoke ({ query, namespace? }) -> MemoryRow[]
  memForget: 'wall:mem-forget', // invoke (id)
  memFiles: 'wall:mem-files', // invoke -> { name, text }[] | null (null while the setting is off)
  layoutGet: 'wall:layout-get', // invoke -> Layout
  layoutSet: 'wall:layout-set', // invoke (LayoutPatch) -> Layout (validated, saved)
  visible: 'wall:visible', // renderer -> main: ids of the panes in the grid, when they change
  sys: 'wall:sys', // main -> renderer: SysLoad, every 2 s
  summary: 'wall:summary', // main -> renderer: (id, Summary); all-empty = a new conversation: forget everything shown for this agent
  bulletinList: 'wall:bulletin-list', // invoke -> BulletinList (open issues, oldest first)
  bulletinSearch: 'wall:bulletin-search', // invoke (query) -> BulletinList (closed issues, newest first)
  bulletinClose: 'wall:bulletin-close', // invoke (id) -> boolean
  bulletinCloseAll: 'wall:bulletin-close-all', // invoke (ids) -> number closed
  bulletinReopen: 'wall:bulletin-reopen', // invoke (id) -> boolean
  bulletinMerge: 'wall:bulletin-merge', // invoke (from, into) -> boolean
  bulletinDelete: 'wall:bulletin-delete', // invoke (id) -> boolean
  bulletinHelp: 'wall:bulletin-help', // invoke (id) -> { why }; why = no helper started
  bulletinHelpCopied: 'wall:bulletin-help-copied', // invoke (id) -> boolean
  requestSave: 'wall:request-save', // invoke (RequestDraft) -> { why, launched? }; why = it was not done
  requestBack: 'wall:request-back', // invoke (id) -> boolean: not sent after all, kept
  requestDrop: 'wall:request-drop', // invoke (id) -> boolean
  bulletinChanged: 'wall:bulletin-changed', // main -> renderer: list again
  chatView: 'wall:chat-view', // invoke (room?, count, since?) -> ChatState
  chatSend: 'wall:chat-send', // invoke (agent, text) -> boolean: false = it cannot be reached
  chatTake: 'wall:chat-take', // invoke (message) -> its text, or undefined = already typed
  chatChanged: 'wall:chat-changed', // main -> renderer: view again
  roomView: 'wall:room-view', // invoke (count, since?) -> RoomState
  roomSend: 'wall:room-send', // invoke (text, agent ids | 'everyone') -> boolean
  roomGo: 'wall:room-go', // invoke ('continue' | 'end') -> boolean
  roomAsk: 'wall:room-ask', // invoke (post, ai, yes) -> boolean: the owner's answer to a RoomAsk
  aisState: 'wall:ais-state', // invoke -> AisState
  aisKey: 'wall:ais-key', // invoke (key) -> '' or why not; a key never comes back
  aisSignIn: 'wall:ais-sign-in', // invoke ('openai' | 'openrouter') -> '' or why not, once the browser is done
  aisCancel: 'wall:ais-cancel',
  aisModels: 'wall:ais-models', // invoke -> AiModel[] | undefined
  aisPick: 'wall:ais-pick', // invoke (ids) -> AisState
  aisDisconnect: 'wall:ais-disconnect', // invoke (AiCompany) -> AisState
  roomChanged: 'wall:room-changed', // main -> renderer: view again
  tasksView: 'wall:tasks-view', // invoke -> TaskLists
  taskAdd: 'wall:task-add', // invoke (folder, text) -> '' or why not
  taskPress: 'wall:task-press', // invoke (n, changed, what, text) -> boolean
  tasksChanged: 'wall:tasks-changed' // main -> renderer: view again
} as const

export interface LaunchOpts {
  tab?: string
  cwd?: string
  name?: string
}

export interface WallApi {
  onAgents(cb: (agents: Agent[]) => void): () => void
  onEvents(cb: (batch: { id: string; events: AgentEvent[] }[]) => void): () => void
  onPtyData(cb: (id: string, data: string) => void): () => void
  onPtyExit(cb: (id: string, code: number) => void): () => void
  onTodos(cb: (todos: Todo[]) => void): () => void
  onPlan(cb: (updates: PlanUpdate[]) => void): () => void
  onFocusAgent(cb: (id: string) => void): () => void
  onSummary(cb: (id: string, s: Summary) => void): () => void
  onSys(cb: (s: SysLoad) => void): () => void
  setVisible(ids: string[]): void
  launch(opts: LaunchOpts): Promise<{ id: string; tab: string } | null> // null: the owner chose no folder
  resume(id: string): Promise<Agent>
  onWatched(cb: (a: Agent, why: string) => void): () => void
  write(id: string, data: string): void
  interrupt(id: string): void
  stop(id: string): void
  resize(id: string, cols: number, rows: number): void
  tick(id: string, note?: string): void
  approve(lead: string, task: string): void
  rename(id: string, conversation: string, name: string): Promise<boolean>
  getSettings(): Promise<SettingsState>
  setSettings(patch: Partial<KitchenConfig>): Promise<KitchenConfig>
  openDataDir(): Promise<void>
  memorySearch(q: { query: string; namespace?: string }): Promise<MemoryRow[]>
  memoryForget(id: number): Promise<void>
  memoryFiles(): Promise<{ name: string; text: string }[] | null>
  getLayout(): Promise<Layout>
  setLayout(patch: LayoutPatch): Promise<Layout>
  onBulletin(cb: () => void): () => void
  bulletinList(): Promise<BulletinList>
  bulletinSearch(query: string): Promise<BulletinList>
  bulletinClose(id: number): Promise<boolean>
  /** Closes those still plain notes to check, and says how many. */
  bulletinCloseAll(ids: number[]): Promise<number>
  bulletinReopen(id: number): Promise<boolean>
  bulletinMerge(from: number, into: number): Promise<boolean>
  bulletinDelete(id: number): Promise<boolean>
  /** Starts a helper for this problem. `why`: none started. */
  bulletinHelp(id: number): Promise<{ why: string }>
  /** Its advice was copied for the chef. */
  bulletinHelpCopied(id: number): Promise<boolean>
  /** Keeps, sends or hands over what the owner wrote. `why`: it was not done; `launched`: the new chef. */
  requestSave(r: RequestDraft): Promise<{ why: string; launched?: string }>
  requestBack(id: number): Promise<boolean>
  requestDrop(id: number): Promise<boolean>
  onChat(cb: () => void): () => void
  /** The newest `count` messages of `room`, or all from message `since` on when those are more. */
  chatView(room: string | undefined, count: number, since?: string): Promise<ChatState>
  chatSend(agent: string, text: string): Promise<boolean>
  chatTake(message: string): Promise<string | undefined>
  onRoom(cb: () => void): () => void
  /** The newest `count` messages, or all from message `since` on when those are more. */
  roomView(count: number, since?: number): Promise<RoomState>
  /** `to`: the chefs to wake. False: not saved. */
  roomSend(text: string, to: string[] | 'everyone'): Promise<boolean>
  /** The owner's answer when agents have written 6 times without them. */
  roomGo(what: 'continue' | 'end'): Promise<boolean>
  /** The owner's answer to a chef's question for an AI. False: it does not wait any more, or could not be saved. */
  roomAsk(post: number, ai: string, yes: boolean): Promise<boolean>
  aisState(): Promise<AisState>
  /** '' = connected, else why not. */
  aisKey(key: string): Promise<string>
  aisSignIn(what: 'openai' | 'openrouter'): Promise<string>
  aisCancel(): void
  /** undefined: the list could not be read. */
  aisModels(): Promise<AiModel[] | undefined>
  aisPick(ids: string[]): Promise<AisState>
  aisDisconnect(what: AiCompany): Promise<AisState>
  onTasks(cb: () => void): () => void
  tasksView(): Promise<TaskLists>
  /** '' = added, else why not. */
  taskAdd(folder: string, text: string): Promise<string>
  /** False: the task is not as it was shown any more, or it could not be saved. */
  taskPress(n: number, changed: number, what: TaskPress, text?: string): Promise<boolean>
}

export type MemoryKind = 'decision' | 'convention' | 'learning'
export interface MemoryRow {
  id: number
  ts: number
  namespace: string
  kind: MemoryKind
  text: string
}
