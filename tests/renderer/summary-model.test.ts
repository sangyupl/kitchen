import { describe, it, expect } from 'vitest'
import { describeTool, helpersAtWork, latestTask, lastWork, stripText } from '../../src/renderer/summary-model'
import { QUIET_MS } from '../../src/renderer/grid-layout'
import type { Agent, AgentEvent, AgentStatus } from '../../src/shared/types'

const mk = (status: AgentStatus, over: Partial<Agent> = {}): Agent => ({
  id: 'a', kind: 'outside', steerable: false, title: 'Fix login', tab: 't', status, filePath: 'a', lastActivity: 0, ...over
})
const tool = (name: string, input: unknown): AgentEvent => ({ kind: 'tool_use', id: 'x', name, input, ts: 1 })
const say: AgentEvent = { kind: 'text', role: 'assistant', text: 'ok', ts: 1 }

describe('describeTool', () => {
  it.each([
    ['Bash', { command: 'ls', description: 'Listing the folder' }, 'Listing the folder'],
    ['Read', { file_path: 'C:\\x\\src\\grid.ts' }, 'Reading grid.ts'],
    ['Read', { command: 'C:/x/src/grid.ts' }, 'Reading grid.ts'], // slimEvent keeps the path under "command"
    ['Edit', { file_path: '/x/grid.ts' }, 'Editing grid.ts'],
    ['MultiEdit', { file_path: '/x/grid.ts' }, 'Editing grid.ts'],
    ['Write', { file_path: '/x/grid.ts' }, 'Editing grid.ts'],
    ['NotebookEdit', { notebook_path: '/x/n.ipynb' }, 'Editing n.ipynb'],
    ['Bash', { command: 'npx vitest run' }, 'Running the tests'],
    ['Bash', { command: 'pytest -q' }, 'Running the tests'],
    ['Bash', { command: 'npm test' }, 'Running the tests'],
    ['Bash', { command: 'git commit -m x' }, 'Saving a commit'],
    ['Bash', { command: 'git push origin main' }, 'Uploading to GitHub'],
    ['Bash', { command: 'npm ci' }, 'Installing packages'],
    ['Bash', { command: 'pip install x' }, 'Installing packages'],
    ['Bash', { command: 'npm run typecheck' }, 'Building and checking the code'],
    ['PowerShell', { command: 'npx tsc --noEmit' }, 'Building and checking the code'],
    ['Bash', { command: 'ls -la' }, 'Running a command'],
    ['Bash', { command: 'npm run test' }, 'Running the tests'],
    ['Bash', { command: 'python -m pytest -q' }, 'Running the tests'],
    ['Bash', { command: 'git -C ../x commit -m y' }, 'Saving a commit'],
    ['Bash', { command: 'npm install' }, 'Installing packages'],
    ['Bash', { command: 'python -m pip install x' }, 'Installing packages'],
    ['Bash', { command: 'npm run build' }, 'Building and checking the code'],
    ['Bash', { command: 'npx electron-vite build' }, 'Building and checking the code'],
    // words inside arguments or quotes are not what the command runs
    ['Bash', { command: 'npm install vitest' }, 'Installing packages'],
    ['Bash', { command: 'pip install pytest' }, 'Installing packages'],
    ['Bash', { command: 'git commit -m "add npm test script"' }, 'Saving a commit'],
    ['Bash', { command: 'git commit -m "x && npm test"' }, 'Saving a commit'],
    ['Bash', { command: 'echo "a; npm test"' }, 'Running a command'],
    ['Bash', { command: 'echo "a; npm test' }, 'Running a command'], // cut off inside a quote
    ['Bash', { command: "git commit -m 'x && npm test" }, 'Saving a commit'],
    ['Bash', { command: 'ls build/' }, 'Running a command'],
    ['Bash', { command: 'cat build.log' }, 'Running a command'],
    ['Bash', { command: 'rm -rf dist build' }, 'Running a command'],
    // a chain takes its first part with a known label
    ['Bash', { command: 'cd x && npm test && git push' }, 'Running the tests'],
    ['Bash', { command: 'cd x; ls | grep a' }, 'Running a command'],
    ['Grep', { pattern: 'x' }, 'Searching the code'],
    ['Glob', { pattern: 'x' }, 'Searching the code'],
    ['WebSearch', { query: 'x' }, 'Searching the web'],
    ['WebFetch', { url: 'x' }, 'Reading a web page'],
    ['Task', {}, 'Started a helper agent'],
    ['Agent', {}, 'Started a helper agent'],
    ['mcp__github__create_issue', {}, 'Using github'],
    ['SendMessage', {}, 'Talking to another agent'],
    ['TodoWrite', {}, 'Using TodoWrite']
  ])('%s %j -> %s', (name, input, out) => expect(describeTool(name, input)).toBe(out))
})

describe('latestTask', () => {
  it('skips short prompts', () => expect(latestTask('Fix the login page now', 'yes')).toBe('Fix the login page now'))
  it('takes a long prompt on one line', () => expect(latestTask(undefined, 'Fix the\n  login page now')).toBe('Fix the login page now'))
})

describe('lastWork', () => {
  it('skips results, usage and user texts', () => {
    const evs: AgentEvent[] = [tool('Read', {}), { kind: 'tool_result', toolUseId: 'x', text: 'r', isError: false, ts: 2 }, { kind: 'text', role: 'user', text: 'hi', ts: 3 }]
    expect(lastWork(evs)).toBe(evs[0])
    expect(lastWork([])).toBeUndefined()
  })
})

describe('stripText', () => {
  it('a chef whose turn ended with helpers still working says so', () => {
    const now = (n: number) => stripText(mk('idle'), undefined, undefined, undefined, 0, n).now
    expect([now(1), now(3)]).toEqual(['Waiting for 1 helper', 'Waiting for 3 helpers'])
  })
  it('counts the running helpers below a chef, while they are not long silent', () => {
    const NOW = 100 * 60_000
    const kid = (id: string, parentId: string, silentMin: number, status: AgentStatus = 'running') => mk(status, { id, parentId, lastActivity: NOW - silentMin * 60_000 })
    const kids = [kid('b', 'a', 1), kid('c', 'b', 15), kid('d', 'a', 31), kid('e', 'a', 1, 'done'), kid('f', 'x', 1)]
    expect(helpersAtWork(mk('idle'), kids, NOW)).toBe(2)
    expect(helpersAtWork(mk('idle', { kind: 'launched' }), kids, NOW)).toBe(1) // ten minutes, as on the Bulletin
  })
  it('no events', () => expect(stripText(mk('running'), undefined, undefined, undefined)).toEqual({ doing: 'Fix login', now: 'Starting', next: 'Not known yet' }))
  it('needs-you beats the summary', () => {
    const s = stripText(mk('needs-you'), undefined, undefined, { doing: 'd', now: 'busy', next: 'n' })
    expect(s.now).toBe('Waiting for you')
  })
  it.each([
    ['idle', 'Waiting for your next message'],
    ['done', 'Finished'],
    ['failed', 'Stopped with an error']
  ] as const)('%s status', (st, now) => expect(stripText(mk(st), undefined, undefined, undefined).now).toBe(now))
  it('ai text wins over the tool and the prompt', () => {
    const s = stripText(mk('running'), tool('Read', { file_path: 'a.ts' }), 'a long prompt from the owner', { doing: 'D', now: 'N', next: 'X' })
    expect(s).toEqual({ doing: 'D', now: 'N', next: 'X' })
  })
  it('doing: subagent title, else prompt, else title', () => {
    expect(stripText(mk('running', { kind: 'subagent' }), undefined, 'a long prompt from the owner', undefined).doing).toBe('Fix login')
    expect(stripText(mk('running'), undefined, 'a long prompt from the owner', undefined).doing).toBe('a long prompt from the owner')
  })
  it('now follows the last tool or reply', () => {
    expect(stripText(mk('running'), tool('Read', { file_path: '/a/b.ts' }), undefined, undefined).now).toBe('Reading b.ts')
    expect(stripText(mk('running', { lastActivity: 1 }), say, undefined, undefined, 2).now).toBe('Writing a reply')
  })
  it('a reply left alone for a while is a finished turn', () => {
    expect(stripText(mk('running', { lastActivity: 0 }), say, undefined, undefined, QUIET_MS + 1).now).toBe('Finished its turn')
    expect(stripText(mk('running', { lastActivity: 0 }), tool('Read', {}), undefined, undefined, QUIET_MS + 1).now).toBe('Reading a file')
  })
  it('next: done says so, else not known', () => {
    expect(stripText(mk('done'), undefined, undefined, { doing: '', now: '', next: 'x' }).next).toBe('Nothing, it is finished')
    expect(stripText(mk('failed'), undefined, undefined, { doing: '', now: '', next: 'x' }).next).toBe('Nothing, it stopped')
    expect(stripText(mk('running'), undefined, undefined, { doing: '', now: '', next: 'x' }).next).toBe('x')
  })
  it('one line even when the title has newlines', () => expect(stripText(mk('running', { title: 'a\nb' }), undefined, undefined, undefined).doing).toBe('a b'))
})

describe('stripText with a summary', () => {
  const ai = { doing: 'D', now: 'Editing the page', next: 'X' }
  it('a finished turn beats the summary text', () => {
    expect(stripText(mk('running', { lastActivity: 0 }), say, undefined, ai, QUIET_MS + 1).now).toBe('Finished its turn')
    expect(stripText(mk('running', { lastActivity: 0 }), say, undefined, ai, 1).now).toBe('Editing the page')
  })
  it('an all-empty summary is the same as none', () => {
    expect(stripText(mk('running'), undefined, undefined, { doing: '', now: '', next: '' })).toEqual(stripText(mk('running'), undefined, undefined, undefined))
  })
})
