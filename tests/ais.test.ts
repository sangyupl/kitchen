import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Ais } from '../src/main/ais'
import { Room } from '../src/main/room'
import { AI_DAY } from '../src/shared/ais'
import type { Agent } from '../src/shared/types'

const KEY = 'made-up-key-for-the-fake-server'
const G = 'ai:google'
const N = 'ai:or:nvidia/nemo-3:free'
let dir: string
let server: http.Server
let got: { url: string; auth?: string; body: any }[]
let reply: (q: { url: string; body: any }) => { status?: number; json?: unknown; sse?: object[]; wait?: Promise<void> }
let opened: string[]
let safe: boolean
let agents: Map<string, Agent>
let wakes: string[]
let ais: Ais
let room: Room
let k: number
const says = (text: unknown): object => ({ choices: [{ message: { content: text } }] })
const crypt = { isEncryptionAvailable: () => safe, encryptString: (s: string) => Buffer.from(s, 'utf8').reverse(), decryptString: (b: Buffer) => Buffer.from(b).reverse().toString('utf8') }

const startAis = (): Ais => {
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return new Ais({ file: path.join(dir, 'ais.json'), crypt, open: (u) => void opened.push(u), onChange: () => room?.tick(), urls: { google: at + '/g', openrouter: at + '/or', openrouterAuth: at + '/auth', openai: at + '/oa', openaiAuth: at + '/oauth-server' } })
}
const startRoom = (): Room =>
  new Room({
    file: path.join(dir, 'room.db'),
    registry: { get: (id) => agents.get(id), holder: (id) => [...agents.values()].find((a) => a.conversation === id), conversation: (id) => agents.get(id)?.conversation ?? id, folder: (id) => `/secret-folder/${id}` },
    chat: { nameOf: (id) => agents.get(id)!.title, reachable: () => Object.fromEntries([...agents.keys()].map((id) => [id, 'now' as const])) },
    delivery: { send: (key) => void wakes.push(key) },
    ais,
    owns: () => true,
    tasks: () => '',
    limit: () => 10,
    on: () => true
  })
const post = async (who: string, text: string, ...to: string[]): Promise<string> => {
  const id = 'p' + ++k
  room.read({ sessionId: who }, [JSON.stringify({ timestamp: new Date().toISOString(), type: 'call-started', toolUseId: id, name: 'mcp__kitchen-room__room_post', input: { text, to } })])
  return (await room.ask('room_post', id)).text
}
const asked = (): any[] => got.filter((q) => q.url.endsWith('/chat/completions'))
const last = (): any => room.view(99).messages.at(-1)
const until = (f: () => boolean): Promise<void> => vi.waitFor(() => expect(f()).toBe(true), { timeout: 3000, interval: 5 })
const tell = async (text: string, ...to: string[]): Promise<void> => {
  const n = asked().length
  room.post(text, to)
  await until(() => asked().length === n + to.length && !room.view(99).messages.some((m) => m.named.some((x) => x.ai && x.state === 'typed')))
}
const connect = async (): Promise<void> => expect(await ais.key(KEY)).toBe('')
/** The owner allows it in the browser. */
const signIn = async (): Promise<void> => {
  const n = opened.length
  const done = ais.signIn()
  await until(() => opened.length > n)
  const u = new URL(opened.at(-1)!).searchParams
  await fetch(`${u.get('callback_url')}?code=c1&state=${u.get('state')}`)
  expect(await done).toBe('')
  await ais.models()
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ais-'))
  ;[got, opened, wakes, safe, k] = [[], [], [], true, 0]
  reply = ({ url }) =>
    url.startsWith('/or/models') ? { json: { data: [{ id: 'nvidia/nemo-3:free', name: 'NVIDIA: Nemo 3 (free)' }, { id: 'x-ai/grok-9', name: 'xAI: Grok 9' }, { id: 'a/nemo-3', name: 'A: Nemo 3' }, { id: 'google/gemini', name: 'Gemini' }, { id: '../x:free', name: 'Bad' }, { id: 'x-ai/grok-8', name: 'Grok 8' }] } }
    : url === '/or/auth/keys' ? { json: { key: KEY } }
    : url === '/g/models' ? { json: { data: [{ id: 'models/gemini-3.8-flash' }] } }
    : { json: says('An answer') }
  server = http.createServer((q, a) => {
    let raw = ''
    q.on('data', (d) => (raw += d))
    q.on('end', async () => {
      const one = { url: q.url!, auth: q.headers.authorization, body: raw ? (raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw))) : undefined }
      got.push(one)
      const { status = 200, json = {}, sse, wait } = reply(one)
      await wait
      a.writeHead(status).end(sse ? sse.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('') : JSON.stringify(json))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  agents = new Map(['A', 'B'].map((id) => [id, { id, kind: 'launched', steerable: true, title: `Chef ${id}`, conversation: id, tab: 'x', status: 'idle', filePath: '', lastActivity: 1 }]))
  ais = startAis()
  room = startRoom()
  room.tick()
})
afterEach(() => {
  ais.cancel()
  room.close()
  server.closeAllConnections()
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('connecting', () => {
  it('checks a key at once, keeps it encrypted, and never shows it to the page or a log', async () => {
    const logs = ['log', 'warn', 'error'].map((x) => vi.spyOn(console, x as 'log'))
    expect(await ais.key('short')).toMatch(/does not look like a key/)
    expect(got).toEqual([])
    reply = () => ({ status: 400, json: { error: KEY } })
    expect(await ais.key(KEY)).toBe('Google refused this key. Copy it again, all of it.')
    expect(ais.list()).toEqual([])
    reply = () => ({ json: { data: [] } })
    expect(await ais.key(KEY)).toMatch(/lists no Gemini/)
    reply = ({ url }) => ({ json: url === '/g/models' ? { data: ['gemini-3.9-flash', 'gemini-10-flash', 'gemini-11-flash-image'].map((id) => ({ id: 'models/' + id })) } : says('x') })
    await connect()
    expect(got.at(-1)).toMatchObject({ url: '/g/models', auth: 'Bearer ' + KEY })
    await tell('Hi', G)
    expect(asked()[0].body.model).toBe('gemini-10-flash')
    expect(fs.readFileSync(path.join(dir, 'ais.json'), 'utf8')).not.toContain(KEY)
    expect(JSON.stringify([ais.state(), room.view(99), logs.map((l) => l.mock.calls)])).not.toContain(KEY)
    expect(startAis().list()).toEqual(ais.list()) // after a restart
    ais.disconnect('google')
    expect(fs.existsSync(path.join(dir, 'ais.json'))).toBe(false)
    vi.restoreAllMocks()
  })

  it('writes no key where it cannot be encrypted', async () => {
    safe = false
    await connect()
    expect([ais.state().saves, ais.list().length, fs.existsSync(path.join(dir, 'ais.json'))]).toEqual([false, 1, false])
  })

  it('takes only the answer to its own sign-in', async () => {
    const done = ais.signIn()
    await until(() => opened.length === 1)
    const u = new URL(opened[0]).searchParams
    const back = u.get('callback_url')!
    expect(new URL(back).hostname).toBe('127.0.0.1')
    expect([u.get('limit'), u.get('expiration'), u.get('code_challenge_method')]).toEqual(['5', '90-days', 'S256'])
    expect(ais.state().signing).toBe('openrouter')
    for (const q of [back + '?code=evil&state=wrong', new URL(back).origin + '/connected?code=evil', back, new URL(back).origin + '//']) expect((await fetch(q)).status).toBe(400)
    expect(got).toEqual([])
    expect((await fetch(`${back}?code=c1`)).status).toBe(200) // also if `state` does not come back
    expect(await done).toBe('')
    expect(got).toHaveLength(1)
    expect(createHash('sha256').update(got[0].body.code_verifier).digest('base64url')).toBe(u.get('code_challenge'))
    await expect(fetch(back)).rejects.toThrow() // nobody listens any more
    const second = ais.signIn()
    ais.cancel()
    expect(await second).toBe('Stopped.')
  })

  it('Cancel holds until the end, and what cannot be saved is not connected', async () => {
    let free!: () => void
    reply = () => ({ json: { key: KEY }, wait: new Promise((r) => (free = r)) })
    const enter = async (): Promise<{ done: Promise<string> }> => {
      const [n, seen] = [opened.length, got.length]
      const done = ais.signIn()
      await until(() => opened.length > n)
      await fetch(new URL(opened.at(-1)!).searchParams.get('callback_url') + '?code=c1')
      await until(() => got.length > seen)
      return { done }
    }
    const one = await enter()
    ais.cancel()
    free()
    expect(await one.done).toBe('Stopped.')
    await new Promise((r) => setTimeout(r, 30))
    expect(ais.state().openrouter).toBe(false)
    const disk = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk full') })
    const two = await enter()
    free()
    expect(await two.done).toMatch(/could not save/)
    expect([ais.state().openrouter, fs.readdirSync(dir).some((f) => f.startsWith('ais.json'))]).toEqual([false, false])
    disk.mockRestore()
  })

  it('offers today’s models, and lets in only what was offered, three at most', async () => {
    await signIn()
    expect(await ais.models()).toEqual([{ id: N, name: 'Nemo 3' }, { id: 'ai:or:x-ai/grok-9', name: 'Grok 9' }]) // "gemini" is taken
    expect(got.filter((q) => q.url.startsWith('/or/models')).every((q) => !q.auth)).toBe(true)
    ais.pick([N, N, 'ai:or:evil/model', 'ai:or:x-ai/grok-8'])
    expect(ais.state().picked).toEqual([N])
    expect(room.view(0).members.at(-1)).toMatchObject({ id: N, handle: 'nemo-3', name: 'Nemo 3' })
    reply = () => ({ status: 500 })
    expect(await ais.models()).toBeUndefined()
  })
})

describe('what leaves the computer', () => {
  beforeEach(connect)

  it('sends the owner’s question once, with the AI conversation and nothing of the chefs', async () => {
    room.post('Only for chefs', ['A'])
    room.post('For nobody', [])
    await post('A', 'Chef talk about the secret menu', 'c2')
    await tell('First question', G)
    expect(asked()).toHaveLength(1)
    expect(asked()[0].body.messages[1].content).toBe('First question')
    expect(last()).toMatchObject({ text: 'An answer', from: { id: G, handle: 'gemini', name: 'Gemini' } })
    await tell('Second question', G)
    const sent = asked()[1].body.messages[1].content
    expect(sent).toContain(JSON.stringify([{ from: 'owner', text: 'First question' }, { from: 'Gemini', text: 'An answer' }]))
    expect(JSON.stringify(got)).not.toMatch(/menu|chefs|nobody|Chef A|secret-folder/)
  })

  it('names no AI for @everyone', () => {
    room.post('Hello all', 'everyone')
    expect(last().named.map((x: any) => x.name)).toEqual(['Chef A', 'Chef B'])
    expect(asked()).toEqual([])
  })

  it('a chef’s text waits for the owner, whatever else is pressed, and goes out alone and once', async () => {
    await tell('The owner’s own', G)
    expect(await post('A', 'Chef\u200b question\u{e0041}', 'gemini', 'c2')).toMatch(/c2 will be woken.*gemini is an AI outside this computer: the owner sees your text first/)
    const { asks } = room.view(0)
    expect(asks).toEqual([{ post: expect.any(Number), ai: G, name: 'Gemini', from: 'Chef A', text: 'Chef question' }])
    expect(await post('A', 'Another', 'gemini')).toMatch(/still waits for the owner. Not posted/)
    for (let i = 0; i < 6; i++) await post('A', 'x' + i, 'c2')
    expect(room.view(0).pause).toBe('asked')
    expect(room.go('continue')).toBe(true)
    await tell('Meanwhile', G)
    expect(asked()).toHaveLength(2)
    expect(asked()[1].body.messages[1].content).not.toContain('Chef')
    wakes = []
    expect(room.allow(asks[0].post, G, true)).toBe(true)
    expect(room.allow(asks[0].post, G, true)).toBe(false) // pressed twice
    await until(() => last().named.length === 1)
    expect(asked()).toHaveLength(3)
    expect(asked()[2].body.messages[1].content).toBe('Chef question')
    expect(last().named).toEqual([{ name: 'Chef A', handle: 'c1', state: 'due' }]) // the asker is woken
    await tell('After it', G)
    expect(asked()[3].body.messages[1].content).not.toContain('Chef')
  })

  it('a refused text goes nowhere, nor one from before it was connected again', async () => {
    await post('A', 'Refused words', 'gemini')
    expect(room.allow(room.view(0).asks[0].post, G, false)).toBe(true)
    await post('A', 'Old words', 'gemini')
    const old = room.view(0).asks[0].post
    await new Promise((r) => setTimeout(r, 3))
    ais.disconnect('google')
    expect(room.view(0).asks).toEqual([])
    await connect()
    expect(room.allow(old, G, true)).toBe(false)
    await tell('Hello', G)
    expect(JSON.stringify(asked())).not.toMatch(/words/)
    expect(asked()).toHaveLength(1)
  })

  it('a new AI does not get what was written before it was connected; the page names who goes along', async () => {
    await tell('To Gemini, early', G)
    await signIn()
    await new Promise((r) => setTimeout(r, 3))
    ais.pick([N])
    await tell('To Nemo', N)
    expect(asked()[1].body).toMatchObject({ model: 'nvidia/nemo-3:free', provider: { data_collection: 'deny' }, messages: [{}, { content: 'To Nemo' }] })
    const along = (): unknown[] => room.view(0).members.filter((m) => m.along).map((m) => m.along)
    expect(along()).toEqual([['Nemo 3'], []])
    await tell('Both of you', G, N)
    expect(along()).toEqual([['Nemo 3'], ['Gemini']])
  })

  it('20 messages or 12,000 letters at most', async () => {
    for (let i = 0; i < 12; i++) await tell(`q${i} ` + 'x'.repeat(1500), G)
    const text = asked().at(-1).body.messages[1].content as string
    expect(text.length).toBeLessThan(15_000)
    expect(text).toContain('q10')
    expect(text).not.toContain('q1 ')
  })
})

describe('what comes back', () => {
  beforeEach(connect)

  it('says in plain words why there is no answer, and never tries twice', async () => {
    const why = async (status: number, json?: unknown): Promise<string> => {
      reply = () => ({ status, json })
      await tell('q', G)
      return last().named[0].why
    }
    expect(await why(401)).toMatch(/key was refused/)
    expect(await why(400, { error: { message: 'API key not valid ' + KEY } })).toMatch(/key was refused/)
    expect(await why(402)).toMatch(/credit/)
    expect(await why(429)).toMatch(/limit is reached/)
    expect(await why(404)).toMatch(/does not offer/)
    expect(await why(500)).toMatch(/error 500/)
    expect(await why(200, says(' '))).toMatch(/empty/)
    expect(await why(200, { error: { code: 429 } })).toMatch(/limit is reached/)
    expect(asked()).toHaveLength(8)
    reply = () => ({ json: says('ok') })
    await tell('again', G)
    expect(asked().at(-1).body.messages[1].content).toBe('again') // what failed is not sent along
  })

  it('cuts a long answer, and takes out what cannot be seen', async () => {
    reply = () => ({ json: says('\u202ey\u200b'.repeat(5000)) })
    await tell('q', G)
    expect(last().text).toHaveLength(2000)
  })

  it('after a restart an open question is failed and not asked again; a late answer to a disconnected AI is dropped', async () => {
    let free!: () => void
    reply = ({ url }) => (url.endsWith('completions') ? { json: says('late'), wait: new Promise((r) => (free = r)) } : {})
    room.post('q', [G])
    await until(() => asked().length === 1)
    room.close()
    room = startRoom()
    room.tick()
    expect(last().named[0]).toMatchObject({ state: 'failed', why: 'Kitchen was closed before the answer came.' })
    free()
    room.post('q2', [G])
    await until(() => asked().length === 2)
    ais.disconnect('google')
    free()
    await new Promise((r) => setTimeout(r, 50))
    expect(room.view(9).messages.map((m) => m.text)).toEqual(['q', 'q2'])
    expect(last().named[0]).toMatchObject({ state: 'failed' })
    expect(asked()).toHaveLength(2)
  })

  it('keeps an answer until the busy file takes it, and End takes back what waits', async () => {
    const save = vi.spyOn(room as any, 'tx')
    let free!: () => void
    reply = () => ({ json: says('kept'), wait: new Promise((r) => (free = r)) })
    room.post('q', [G])
    await until(() => asked().length === 1)
    save.mockImplementationOnce(() => { throw new Error('busy') })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    free()
    await until(() => save.mock.calls.length === 2)
    expect(last().named[0].state).toBe('typed')
    room.tick()
    expect(last().text).toBe('kept')
    vi.restoreAllMocks()
    quiet.mockRestore()
    await post('B', 'Waits', 'gemini')
    for (let i = 0; i < 7; i++) await post('A', 'x', 'c2')
    room.go('end')
    expect(room.view(0).asks).toEqual([])
    expect(asked()).toHaveLength(1)
  })

  it('answers 30 times a day, and takes nothing from the chefs’ own numbers', async () => {
    for (let i = 0; i < AI_DAY; i++) await tell('q' + i, G)
    room.post('one more', [G])
    expect(last().named[0].state).toBe('limit')
    await post('A', 'x', 'gemini')
    expect(room.view(0)).toMatchObject({ today: 0, pause: '' })
    expect(room.allow(room.view(0).asks[0].post, G, true)).toBe(true)
    expect(last().named[0].state).toBe('limit')
    expect(asked()).toHaveLength(AI_DAY)
  })

  it('an answer that wakes a chef counts, so a loop stops', async () => {
    for (let i = 0; i < 7; i++) {
      await post('A', 'ask' + i, 'gemini')
      room.allow(room.view(0).asks[0].post, G, true)
      await until(() => !!last().from && last().from.id === G)
    }
    expect(last().named[0].state).toBe('paused')
    expect(room.view(0)).toMatchObject({ today: 6, pause: 'asked' })
  })
})

describe('ChatGPT', () => {
  const O = 'ai:openai'
  const answer = [{ type: 'response.output_text.delta', delta: 'Hel' }, { type: 'response.output_text.delta', delta: 'lo' }, { type: 'response.completed' }]
  let n = 0
  let scope = ''
  let hours = 1
  const enter = async (back = 'code=c&client_id=issued', client = 'dynamic_agent_client'): Promise<string> => {
    const seen = opened.length
    const done = ais.signInChatGpt()
    await until(() => opened.length > seen)
    const u = new URL(opened.at(-1)!).searchParams
    expect(Object.fromEntries(u)).toMatchObject({ client_id: client, ...(client === 'dynamic_agent_client' ? { agent_name_hint: 'Kitchen' } : {}), response_type: 'code', code_challenge_method: 'S256', resource: 'https://api.openai.com/v1', ext_agent_host_id: expect.stringMatching(/^urn:uuid:/), redirect_uri: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/) })
    await fetch(`${u.get('redirect_uri')}?${back}&state=${u.get('state')}`)
    return done
  }
  const tokens = (): any[] => got.filter((q) => q.url.endsWith('/oauth/token')).map((q) => q.body)
  const questions = (): any[] => got.filter((q) => q.url === '/oa/responses')
  beforeEach(() => {
    ;[n, hours, scope] = [0, 1, 'openid offline_access resource.invoke chatgpt.tokens.use.direct']
    reply = ({ url }) =>
      url.endsWith('/oauth/token') ? { json: { access_token: `access${++n}`, refresh_token: `refresh${n}`, expires_in: 3600 * hours, scope } }
      : url === '/oa/models' ? { json: { models: [{ slug: 'gpt-hidden', visibility: 'hide' }, { slug: 'gpt-listed', visibility: 'list' }] } }
      : { sse: answer }
  })
  const say = async (text: string): Promise<void> => {
    room.post(text, [O])
    await until(() => !room.view(9).messages.some((m) => m.named.some((x) => x.state === 'typed')))
  }

  it('signs in with the id it was given, and asks without anything being stored', async () => {
    expect(await enter()).toBe('')
    expect(tokens()[0]).toMatchObject({ grant_type: 'authorization_code', client_id: 'issued', code: 'c' })
    await say('Hi')
    expect(last()).toMatchObject({ text: 'Hello', from: { handle: 'chatgpt', name: 'ChatGPT' } })
    expect(questions()[0]).toMatchObject({ auth: 'Bearer access1', body: { model: 'gpt-listed', store: false, stream: true, input: [{ role: 'user', content: 'Hi' }] } })
    expect(JSON.stringify([ais.state(), room.view(9)]) + fs.readFileSync(path.join(dir, 'ais.json'), 'utf8')).not.toMatch(/access1|refresh1/)
  })

  it('takes a missing scope for all that was asked, and a refused plan for a no', async () => {
    scope = undefined as never
    expect(await enter()).toBe('')
    ais.disconnect('openai')
    const usual = reply
    reply = (q) => (q.url === '/oa/models' ? { status: 403, json: { error: { code: 'subscription_sharing_user_not_eligible' } } } : usual(q))
    expect(await enter()).toMatch(/does not let this ChatGPT plan be used here \(subscription_sharing_user_not_eligible\)/)
    expect(ais.list()).toEqual([])
  })

  it('is not connected without the permission for the plan', async () => {
    scope = 'openid'
    expect(await enter()).toMatch(/did not allow/)
    expect(ais.list()).toEqual([])
  })

  it('says each cause of a failed sign-in, keeps it for the page, and never repeats more than a short code', async () => {
    const usual = reply
    const token = (json: object, status = 200): void => void (reply = (q) => (q.url.endsWith('/oauth/token') ? { status, json } : usual(q)))
    token({ access_token: 'a', id_token: 'i', scope: 'openid profile email' }) // signed in, no plan: no refresh token either
    expect(await enter()).toMatch(/did not allow Kitchen to use your ChatGPT plan/)
    expect(ais.state()).toMatchObject({ openai: false, said: expect.stringMatching(/did not allow Kitchen/) })
    token({ access_token: 'a', scope })
    expect(await enter(undefined, 'issued')).toMatch(/\(no refresh token\)/)
    token({ error: 'invalid_grant', error_description: 'SECRET' }, 400)
    expect(await enter('code=c', 'issued')).toBe('OpenAI did not finish the sign-in (invalid_grant). Try again.')
    token({ error: 'SECRET1' }, 401)
    expect(await enter('code=c', 'issued')).toMatch(/\(error 401\)/)
    token({ error: 'invalid_client' }, 401)
    expect(await enter('code=c', 'issued')).toMatch(/\(invalid_client\)/)
    expect(await enter('code=c')).toMatch(/\(no id for Kitchen\)/) // and the refused id is not used again
    expect(await enter('error=access_denied')).toMatch(/not allowed in the browser \(access_denied\)/)
    reply = usual
    expect(await enter()).toBe('')
    expect(ais.state()).toMatchObject({ openai: true, said: '' })
  })

  it('is the same computer at every try, also after a restart, and forgets an id that never came back', async () => {
    const host = (): string | null => new URL(opened.at(-1)!).searchParams.get('ext_agent_host_id')
    reply = () => ({ status: 400, json: { error: 'invalid_grant' } })
    await enter()
    const first = host()
    ais = startAis()
    await enter('code=c', 'issued')
    expect(host()).toBe(first)
    const stopped = ais.signInChatGpt()
    await until(() => opened.length === 3)
    ais.cancel()
    expect(await stopped).toBe('Stopped.')
    await enter() // as a new one
    expect(host()).toBe(first)
  })

  it('renews once for two questions, saves the new pair, and says when the sign-in is over', async () => {
    hours = 0.01
    await enter()
    hours = 1
    await Promise.all([ais.ask(O, 'a', []), ais.ask(O, 'b', [])])
    expect(tokens().slice(1)).toEqual([expect.objectContaining({ grant_type: 'refresh_token', refresh_token: 'refresh1', client_id: 'issued' })])
    expect(questions().map((q) => q.auth)).toEqual(['Bearer access2', 'Bearer access2'])
    expect(await startAis().ask(O, 'c', [])).toEqual({ text: 'Hello' })
    expect(tokens()).toHaveLength(2)
    vi.useFakeTimers({ now: Date.now() + 2 * 3600_000, toFake: ['Date'] })
    reply = () => ({ status: 429 })
    expect(await ais.ask(O, 'd', [])).toEqual({ why: expect.stringMatching(/^No answer/) }) // only busy
    reply = () => ({ status: 400, json: { error: 'invalid_grant' } })
    expect(await ais.ask(O, 'd', [])).toEqual({ why: expect.stringMatching(/sign-in is over/) })
    vi.useRealTimers()
  })

  it('says why there is no answer', async () => {
    await enter()
    const why = async (r: object): Promise<unknown> => ((reply = () => r), ais.ask(O, 'x', []))
    expect(await why({ status: 403 })).toEqual({ why: expect.stringMatching(/Not in your plan/) })
    expect(await why({ status: 429 })).toEqual({ why: expect.stringMatching(/limit/) })
    expect(await why({ sse: [answer[0], { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }] })).toEqual({ why: expect.stringMatching(/limit/) })
    expect(await why({ sse: [answer[0]] })).toEqual({ why: 'The answer broke off.' })
    expect(await why({ status: 404 })).toEqual({ why: expect.stringMatching(/^OpenAI does not take/) })
    expect(await why({ sse: [{ type: 'response.output_text.delta', delta: 'say [DONE]' }, { type: 'response.completed' }] })).toEqual({ text: 'say [DONE]' })
  })
})
