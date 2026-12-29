import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, vi } from 'vitest'
import { ROOM_LINE } from '../src/shared/user-text'

const TOOL = 'mcp__plugin_kitchen-room_room__room_post'
/** The add-on in a made-up session. */
async function session(env: Record<string, string> = {}, isInteractive = true) {
  vi.resetModules()
  const { register } = await import(/* @vite-ignore */ pathToFileURL(path.join(__dirname, '../resources/room/kitchen-room/hooks/register.js')).href + `?${Math.random()}`)
  const s = { now: 1e12, status: 'idle', draft: '', wake: 1, drop: undefined as string | undefined, closed: false, asked: [] as any[], sent: [] as string[], ring: undefined as (() => Promise<void>) | undefined }
  const $ = {
    env: { get: async (k: string) => ({ APPDATA: 'C:/data', ...env })[k] },
    fs: { read: async () => JSON.stringify({ port: 1, token: 't' }) },
    clock: { now: async () => s.now, every: (_ms: number, f: () => Promise<void>) => void (s.ring = f) },
    session: { id: async () => 's1', info: async () => ({ state: { status: s.status } }) },
    prompt: { read: async () => ({ text: s.draft }), submit: async (o: { text: string }) => (s.sent.push(...Object.values(o)), { drop: s.drop }) },
    http: { fetch: async (_url: string, o: { body: string }) => { if (s.closed) throw new Error('refused'); s.asked.push(JSON.parse(o.body)); return { text: JSON.stringify({ wake: s.wake }) } } }
  }
  const on: Record<string, any> = {}
  register((name: string, ...a: any[]) => void (on[name] = { f: a.at(-1), only: a.length > 1 ? a[0] : undefined }))
  const fire = (name: string, e: object, next: (e: object) => unknown = (x) => x): Promise<any> => on[name].f($, e, next)
  await fire('session.start', { isInteractive })
  return { s, on, fire, later: async (ms: number) => ((s.now += ms), s.ring!()) }
}

it('wakes only a free session with an empty line, once for each new name', async () => {
  const { s, later } = await session()
  s.draft = 'half a sentence'
  await later(3000)
  s.draft = ''
  s.status = 'busy'
  await later(3000)
  expect(s.sent).toEqual([])
  expect(s.asked).toEqual([{ session: 's1', free: false }, { session: 's1', free: false }]) // never what stands in the line
  s.status = 'idle'
  await later(3000)
  expect(s.sent).toEqual([ROOM_LINE]) // word for word Kitchen's own
  await later(120_000)
  expect(s.sent).toHaveLength(1) // the same name again
  s.closed = true
  await later(3000)
})

it('at most one a minute and 20 a day, whatever Kitchen answers', async () => {
  const { s, later } = await session()
  await later(3000)
  s.wake++
  await later(59_000)
  expect(s.sent).toHaveLength(1)
  await later(1000)
  expect(s.sent).toHaveLength(2)
  for (let i = 0; i < 30; i++) (s.wake++, await later(61_000))
  expect(s.sent).toHaveLength(20)
  await later(86_400_000)
  expect(s.sent).toHaveLength(21)
})

it('after a refused wake it waits for a turn that ends', async () => {
  const { s, fire, later } = await session()
  s.drop = 'aborted'
  await later(3000)
  s.drop = undefined
  await later(120_000)
  await fire('turn.complete', { reason: 'aborted' })
  await fire('turn.complete', { reason: 'done', agentId: 'helper' })
  await later(120_000)
  expect(s.sent).toHaveLength(1)
  await fire('turn.complete', { reason: 'done' })
  await later(3000)
  expect(s.sent).toHaveLength(2)
})

it('allows its six tools unless the owner has a rule, and does nothing in Kitchen’s own terminals', async () => {
  const { on, fire } = await session()
  expect(on['tool.check'].only).toEqual({ tool: ['room_post', 'room_read', 'task_list', 'task_add', 'task_claim', 'task_update'].map((t) => TOOL.replace('room_post', t)) })
  const check = (v: object): Promise<object> => fire('tool.check', { tool: TOOL }, () => v)
  expect(await check({ decision: 'ask' })).toEqual({ decision: 'allow' })
  for (const v of [{ decision: 'ask', rule: 'mine' }, { decision: 'ask', hook: 'mine' }, { decision: 'ask', plugin: 'other' }, { decision: 'ask', setting: 'x' }, { decision: 'deny' }]) expect(await check(v)).toEqual(v)
  expect((await session({ KITCHEN_SESSION: 'x' })).s.ring).toBeUndefined()
  expect((await session({}, false)).s.ring).toBeUndefined() // claude -p
})
