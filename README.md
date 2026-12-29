# Kitchen

Kitchen is a Windows desktop app that shows your Claude Code agents at work in one window and lets you type to the ones you start in it.

![Kitchen: a pixel kitchen with a chef for each session, a cook for each subagent, and a list of agents on the left](docs/img/kitchen.png)

*Demo data, not real sessions.*

Claude Code sessions you already have open appear by themselves, to watch. To type to an agent from Kitchen, start it there.

Kitchen is an unofficial project. It is not made by, or affiliated with, Anthropic. The [guide](docs/guide.md) describes every screen and setting.

## Before you start

- Windows 11
- [Node.js](https://nodejs.org) 22.18 or newer
- [Git](https://git-scm.com)
- [Claude Code](https://code.claude.com/docs/en/setup), installed and logged in. Kitchen starts `claude.exe`, so `where.exe claude.exe` must print a path. If it prints nothing although `claude` works, install Claude Code with the native installer from that page, then open a new terminal.

## Install and start your first agent

There is no installer; Kitchen runs from its source. In PowerShell:

```powershell
git clone https://github.com/sangyupl/kitchen
cd kitchen
npm install
npm run dev
```

1. The Kitchen window opens. Leave the terminal open: it runs the app.
2. Press **New agent** at the bottom left and choose your project's folder. If Kitchen already shows a project, the agent starts in that project's folder without asking.
3. A panel opens on the right with Claude Code in it. If Claude asks whether you trust the folder, answer there.
4. Type a request in the panel, as in any terminal.

You should now see a chef in the kitchen, the agent under its project on the left, and your request as a note on the **Bulletin** screen. When the agent asks for permission, it appears under **Needs you** and Windows shows a notification.

Closing Kitchen stops the agents you started in it. Sessions in other terminals keep running.

If something does not work:

- **PowerShell says that running scripts is disabled:** use `npm.cmd install` and `npm.cmd run dev`.
- **"Claude Code was not found":** check `where.exe claude.exe` in a new terminal, then start Kitchen again from there.
- **An open session does not appear:** send it a message. At its start Kitchen looks only at sessions active in the last 10 minutes.
- **A second start opens no window:** Kitchen is already running, and its window comes to the front.

## What uses your Claude plan

The agents are normal Claude Code sessions and use your plan as they would in a terminal. Each text Kitchen types to an agent for you (a request, a chat message, an approval, a finished to-do) is a turn of that agent. The extras below use your plan too, or an API key if one is set.

| Extra | Default | Limit |
|---|---|---|
| Plain-English summaries (Claude Haiku) | Off | At most one call a minute for the agent whose tab you are looking at |
| Bulletin cook: checks finished work (Claude Opus) | Off | 30 checks a day, 5 for one note; it can send unfinished work back to an agent twice for each note |
| Helpers: look into a problem (Claude Sonnet) | Start by themselves: off. **Get help** on a problem always works | 6 a day, 2 at once |
| Everyone room: agents wake each other | Off | 10 wake-ups a day (0 to 50 in Settings); messages from you do not count |

All switches are in Settings > Agents.

## Privacy and what it changes

**Reads:** the session files Claude Code keeps in `%USERPROFILE%\.claude\projects`, and `%USERPROFILE%\.claude\settings.json`, only to show whether you added a Kitchen hook. If you turn it on, also Claude's auto-memory files for your home folder, to show them.

**Stores:** its data in `%APPDATA%\Kitchen`, not encrypted. This includes the full text of requests you type to agents, also in sessions you only watch, until you delete the note on the Bulletin.

**Sends:** no telemetry, and Kitchen's own code sends nothing to the internet. The extras in the table above run through your own Claude Code, so what they read goes to Claude: parts of the session's log, and for helpers also files in the project's folder. Kitchen blanks text in the log that looks like a key or password, but it can miss some.

**Changes for sessions you start in Kitchen:** they get four hooks that report their status to Kitchen on this computer, and tools for a shared task list (and the Everyone room, if you turn it on), which Claude may use without asking you. These are passed at each start.

Kitchen itself writes nothing to Claude's settings. The guide has three optional extras that you add yourself, and that do change them: the shared memory, a hook for all sessions, and an add-on for other terminals.

## Remove it completely

1. Close Kitchen.
2. Only if you added them: remove the add-on, the shared memory and the hook.
   - `claude plugin marketplace remove kitchen`
   - `claude mcp remove --scope user kitchen-memory`
   - Delete the entries that contain `hook-relay.mjs` from `%USERPROFILE%\.claude\settings.json`.
3. Delete the folder `%APPDATA%\Kitchen`. If you used the older version named Fishbowl, delete `%APPDATA%\Fishbowl` too.
4. Delete the `kitchen` folder you cloned.

Your conversations stay: they belong to Claude Code. npm and Electron may keep downloads in their own caches.

## Limits

- Tested by the author only, on Windows 11 only. Not tested on Mac, Linux or Windows 10.
- No installer.
- The add-on for other terminals is experimental.
- Kitchen looks for sessions in `%USERPROFILE%\.claude`. If your `CLAUDE_CONFIG_DIR` is set to another folder, they do not appear.
- Two projects whose folders have the same name are shown as one.
- The extras above do not use a custom `ANTHROPIC_BASE_URL`.
- On a computer at full load, a long message can take about 40 seconds to arrive in an agent's terminal.
- Code for connecting AIs of other companies is there but switched off, and it is untested with real accounts.

## Bugs, security and license

Report bugs under [Issues](https://github.com/sangyupl/kitchen/issues). Please do not paste session logs or keys: issues are public. Report a security problem privately: open the [Security tab](https://github.com/sangyupl/kitchen/security) and press "Report a vulnerability".

[MIT license](LICENSE). Icons and other bundled material: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
