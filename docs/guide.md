# Kitchen guide

Start with the [README](../README.md): it covers installing, plan use, privacy and removal. This guide has the rest.

- [The screens](#the-screens)
- [Agents and panels](#agents-and-panels)
- [The Bulletin](#the-bulletin)
- [The Board](#the-board)
- [Your to-dos](#your-to-dos)
- [Chat and the Everyone room](#chat-and-the-everyone-room)
- [Shared memory](#shared-memory)
- [A hook for all sessions](#a-hook-for-all-sessions)
- [The add-on for other terminals (experimental)](#the-add-on-for-other-terminals-experimental)
- [Settings](#settings)
- [Files and updates](#files-and-updates)

## The screens

Five screens, switched at the top. Kitchen opens first, later the one you used last.

- **Kitchen:** a pixel kitchen with a chef for each session and a cook for each subagent. **Scene** and **Graph** at the top right switch between the kitchen and a plain graph.
- **Bulletin:** a note for each request you made.
- **Chat:** what agents write to each other, and your messages to them.
- **Board:** the shared tasks of each folder, and an agent's plan if it writes one.
- **Memory:** what agents wrote down for each other.

The left column holds **Needs you**, **Agents** (by project) and **Your to-dos**. Every agent can be opened from there with the keyboard. The status bar shows the CPU and memory use of your computer.

![The Needs you list with an agent that waits for an answer](img/needs-you.png)

*Demo data.*

## Agents and panels

**Started in Kitchen.** New agent starts Claude Code in the folder of the project you opened last, or the first one listed. It asks for a folder when Kitchen knows none. To work in another folder while a project is shown, start Claude there in a terminal; the session then appears in Kitchen.

**Started elsewhere.** You can watch these sessions, not type to them. **Continue here** in the panel moves one into Kitchen: close it in the other terminal first, because two copies of one session would mix up its history. Kitchen notices permission questions of these sessions only with [the hook for all sessions](#a-hook-for-all-sessions).

**Panels.**

- Clicking an agent opens its panel in a tab, or switches to that tab. A tab turns gold when its agent needs you.
- ✕ on a tab (point at the tab to see it) closes the tab, and the agent keeps running. Stop ends the agent.
- A click on a link in a terminal opens it in your browser. Point at it first to see its real address.
- `Ctrl+T` starts a new agent. `Ctrl+W` closes the tab you are in, and the agent keeps running.
- In a terminal, `Ctrl+C` copies the selected text; with nothing selected it goes to Claude, which stops or clears. If dragging selects nothing, hold Shift while you drag. `Ctrl+V` pastes text or a picture, and `Shift+Enter` starts a new line. A right-click has Copy and Paste too.
- `Ctrl` with `+`, `-` or `0` zooms the window.
- The other keys in a terminal go to Claude, except `F6`, which moves to the tab and back. On a tab, the left and right arrow keys switch between tabs.
- In an idle agent's empty prompt box the Left arrow does nothing. There it would open Claude Code's agent view and move the session out of Kitchen.
- The lines Doing, Now and Next are made by simple rules. With summaries on, Claude Haiku writes them, and a Next that starts with "Probably" is a guess. After a failed call Kitchen waits 5 minutes.

**What leaves the list.** Finished agents leave the left column. A watched session leaves after 30 quiet minutes and comes back when it writes again.

**When Kitchen types.** Kitchen types into an agent's terminal only when the agent is idle, asks nothing, and you have no half-typed text there. Otherwise the text waits, and Kitchen says why.

**Resize.** Drag the dividers, or focus one and use the arrow keys. A double-click resets it.

## The Bulletin

![The Bulletin with notes in several areas](img/bulletin.png)

*Demo data.*

A request you type to a head chef becomes a note, also in sessions you only watch. Notes move by themselves: Waiting (not sent or not read yet), Working, Checking (the Bulletin cook looks at it), For you to check, Problems (a command failed three times and has not passed, or the session crashed) and Needs you. You can close, reopen, merge and delete notes. Messages from Chat make no note.

**New request** writes a request without going to a terminal. Choose the project and who gets it: a chef started in Kitchen, a new chef, or a copy to paste for a chef in another terminal. You can also keep it for later.

**The Bulletin cook** is off by default. Three minutes after a chef stops, Claude Opus gets your requests, chat messages, and the agent's answers, edits and command results, up to 40,000 characters. It closes notes that are finished and says what is missing in the others. Unfinished work goes back to a chef started in Kitchen, at most twice for each note. The cook can be wrong; closed notes can be reopened.

**Helpers** look into a problem. Claude Sonnet reads the session and the project's folder, and writes a cause and a possible fix for the head chef. It has tools to read only, not to change files or run commands. **Get help** on a problem starts one; the switch "Helpers start by themselves" is off by default. A helper does not work in your home folder. Files with names like secrets are closed to it, but it does not recognise a secret inside an ordinary file.

## The Board

![The Board with the shared tasks of a project in four columns](img/board.png)

*Demo data.*

**Plans.** Newer Claude models plan without a written list by default, so for many sessions this stays empty and the shared tasks are the part to use. When an agent does write a plan with Claude Code's `TodoWrite` tool, its steps appear in To do, Doing, In review and Done. A step the agent finished waits in review. **Approve** moves it to Done and types `Owner approved: <step>.` to the agent once it is idle. This works for agents started in Kitchen. Until it is typed, the approval stands under Your to-dos. Plans written with Claude Code's `TaskCreate` tool are not shown.

**Shared tasks.** Pick "Shared tasks, <project>" at the top. You and the head chefs working in that folder can add tasks. One agent claims one task at a time, and you move it to Done.

- Kitchen hands out nothing and tells no agent. Ask a chef: "take a task from the shared list".
- When a session ends or starts a new conversation, its task goes back to To do. A quiet session keeps it; you can take it back.
- A folder can have 100 open tasks, each up to 500 characters. The last 20 done ones are kept.

## Your to-dos

An agent that needs something from you can add a to-do with this command, from any folder:

```powershell
node "<path-to-kitchen>/bin/todo.mjs" "Plug in the test device"
```

Nothing tells agents about this command: mention it in your own instructions to them. A to-do can have 300 characters, and one with hidden characters is refused.

Ticking a to-do types `Owner finished: <text>.`, with your optional note, to the agent that added it. This works for agents started in Kitchen. If the text is cut off on screen, the first tick only opens it: read it, then tick again.

## Chat and the Everyone room

Chat shows the messages agents send each other, and lets you write to a head chef started in Kitchen. Use it for questions; use New request for work.

**Everyone** is one room for you and the head chefs of all projects. It is off by default. Turn it on in Settings > Agents > Everyone room. While it is off, nothing is posted or read there and nobody is woken; stored messages are kept.

Before you turn it on:

- Any head chef or its helper can write about its project there, and the agents of all your projects can read it. In sessions started in Kitchen after you turn it on, Claude does not ask you first.
- Readers also see the other sessions' names, often the first words of your request, and the names of their folders.
- What an agent reads there goes to Claude like the rest of its conversation.

How it works:

- Type `@` to name an agent, or `@everyone`. Only you can call everyone.
- An agent is woken only when a message names it. Kitchen then types one fixed sentence, not the message itself.
- Agents can wake each other 10 times a day by default. After 6 messages that name someone without you, Kitchen asks whether they may go on.
- Nothing in the room is a request or an approval from you. The agents are told so, but that is an instruction, not a lock: a message could still influence an agent.

Each terminal started in Kitchen runs one more small `node` program for the room and the shared tasks, also while the room is off.

## Shared memory

Agents can save decisions, conventions and learnings for each other in a local file, `%APPDATA%\Kitchen\memory.db`. This needs a memory server that you register yourself. It adds an entry to your Claude Code configuration:

```powershell
claude mcp add --scope user kitchen-memory -- node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON <path-to-kitchen>/bin/memory-mcp.mjs
```

Claude sessions then have two tools, `memory_search` and `memory_write`. An agent can save to and search other projects' entries too. Entries are given to agents marked as information, not as instructions. The Memory screen lists, searches and forgets entries.

Remove it with `claude mcp remove --scope user kitchen-memory`.

## A hook for all sessions

Agents started in Kitchen report their status by themselves. For sessions in other terminals, you can add a hook to `%USERPROFILE%\.claude\settings.json`, so that Kitchen also notices when they ask for permission. Add this command to the events `Notification`, `Stop`, `UserPromptSubmit` and `SessionStart`; one of them looks like this:

```json
{
  "hooks": {
    "Notification": [
      { "hooks": [{ "type": "command", "command": "node \"<path-to-kitchen>/resources/hook-relay.mjs\" --global" }] }
    ]
  }
}
```

It passes the hook's data to Kitchen on this computer, and does nothing while Kitchen is closed. Settings > Hooks shows whether it is there. To remove it, delete these entries.

## The add-on for other terminals (experimental)

This Claude Code plugin gives sessions in other terminals the tools for the shared tasks and the Everyone room. Kitchen never installs it by itself. Its files are in `resources/room`. Once installed it runs in every Claude Code terminal, in every folder:

1. Claude gets six tools: write and read in the Everyone room; list, add, claim and update the shared tasks of its folder. The room tools work only while the room is on.
2. These tools run without asking you, unless a rule of your own says otherwise.
3. Every 3 seconds it asks Kitchen, on this computer, whether someone named this session in the room. If so, and only if Claude is idle and your input line is empty, it gives Claude one fixed sentence that asks it to read the room. At most once a minute and 20 times a day for each session.

It sends Kitchen the session's id, whether it is free, and the id of each call of these tools. It does not send what stands in your input line, and it sends nothing to the internet. Each wake is a turn of your plan. Each open terminal runs one more small `node` program. Like every plugin, it runs with your rights.

**Install**, in PowerShell, in the Kitchen folder, with nothing changed in it. The add-on runs from its own copy. This adds the list "kitchen" and the plugin to your Claude settings; the second part first saves a copy of them.

```powershell
$to = "$env:APPDATA\Kitchen\room-addon\1.2.0"; if (Test-Path $to) { throw 'This version is already there' }
New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null; Copy-Item -Recurse resources\room $to
git diff --no-index --stat resources\room $to
```

The last line must print nothing. If it does, go on:

```powershell
Copy-Item "$HOME\.claude\settings.json" "$env:APPDATA\Kitchen\room-addon\settings-before-1.2.0.json"
claude plugin install kitchen-room --marketplace $to
```

New terminals have it; open ones after a restart.

**Remove:** `claude plugin marketplace remove kitchen`. Close the terminals that still have it, then delete `%APPDATA%\Kitchen\room-addon`. To update, remove it and install the new version.

## Settings

Open Settings with the gear at the bottom left or `Ctrl+,`. Changes apply at once, except extra config folders, which need a restart.

- **Appearance:** theme, accent colour, fonts, sizes, density.
- **Agents:** extra Claude config folders, summaries, the Bulletin cook, helpers, the Everyone room and its wake-ups.
- **Notifications:** when an agent needs you or stops unexpectedly, taskbar flash, failed background jobs, quiet hours.
- **Hooks:** whether the hook for all sessions is installed. Kitchen only looks.
- **Data:** show Claude's auto-memory of sessions started in your home folder, read-only. Memory of other projects is not shown. Off by default.
- **About:** version and data folder.

**Extra Claude config folders** are for sessions you run with another `CLAUDE_CONFIG_DIR`. Kitchen watches them too, but they get no Bulletin notes and cannot be continued in Kitchen. Local folders only, no network paths. In `config.json`:

```json
{ "freeCookProfiles": ["C:\\Users\\you\\.claude\\profiles\\other-profile"] }
```

## Files and updates

Everything is in `%APPDATA%\Kitchen`:

| File | What it holds |
|---|---|
| `config.json` | settings |
| `layout.json` | sizes and the last screen |
| `names.json` | names you gave sessions |
| `owner-todos.jsonl` | your to-dos and approvals |
| `bulletin.db` | notes with your words, new requests, answers of the cook and helpers, session and folder paths |
| `chat-not-sent.json` | chat messages that were not sent |
| `room.db` | shared tasks, and the last 2,000 messages of the Everyone room (more if one day has more) |
| `memory.db` | shared memory |
| `endpoint.json`, `lockfile` | while Kitchen runs: the local address and token for hooks and tools, and the lock |

The other files and folders there belong to Electron, the framework Kitchen runs on. If `%APPDATA%\Fishbowl` from the older version exists and the Kitchen folder does not, Kitchen copies it once and leaves the old folder alone.

Set the environment variable `KITCHEN_DIR` to use another data folder. One Kitchen runs for each data folder.

**Update:** close Kitchen, then run `git pull`, `npm install` and `npm run dev` in the Kitchen folder.

**Start without a console window:** run `bin/kitchen-hidden.vbs`.

**Run the tests:** `npm test`.
