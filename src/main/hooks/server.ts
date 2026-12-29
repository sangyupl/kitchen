import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export interface HookMsg {
  event: 'Notification' | 'Stop' | 'UserPromptSubmit' | 'SessionStart'
  sessionId: string
  notificationType?: string
  message?: string
  source?: string // SessionStart: startup, resume, clear or compact
  launchId?: string
}

/** Answers a JSON question; `sent` runs once the answer has left. */
export type Answerer = (body: Record<string, unknown>) => { body: object; sent?: () => void } | Promise<{ body: object; sent?: () => void }>

const EVENTS = ['Notification', 'Stop', 'UserPromptSubmit', 'SessionStart']
const MAX_BODY = 1_000_000

export function startHookServer(
  token: string
): Promise<{ port: number; address: string; on(cb: (h: HookMsg) => void): void; answer(url: string, f: Answerer): void; close(): void }> {
  const cbs: Array<(h: HookMsg) => void> = []
  const answers = new Map<string, Answerer>()
  const server = createServer((req, res) => {
    const end = (code: number): void => {
      res.statusCode = code
      res.end()
    }
    const answer = answers.get(req.url ?? '')
    if (req.method !== 'POST' || (req.url !== '/hook' && !answer)) return end(404)
    if (req.headers['x-kitchen-token'] !== token) return end(401)
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        chunks.length = 0
        if (!res.writableEnded) end(413) // keep draining so the client sees the 413
      } else chunks.push(c)
    })
    req.on('end', () => {
      if (res.writableEnded) return
      let j: Record<string, unknown>
      try {
        j = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!j || typeof j !== 'object') throw new Error('not an object')
      } catch {
        return end(400)
      }
      if (answer)
        return void Promise.resolve(j).then(answer).then(
          ({ body, sent }) => {
            if (res.destroyed) return // nobody is there to read it
            if (sent) res.once('finish', sent)
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(body))
          },
          (e) => {
            console.error('[kitchen]', req.url, e)
            end(500)
          }
        )
      if (EVENTS.includes(j.hook_event_name as string) && typeof j.session_id === 'string') {
        const msg: HookMsg = {
          event: j.hook_event_name as HookMsg['event'],
          sessionId: j.session_id
        }
        if (typeof j.notification_type === 'string') msg.notificationType = j.notification_type
        if (typeof j.message === 'string') msg.message = j.message
        if (typeof j.source === 'string') msg.source = j.source
        const l = req.headers['x-kitchen-launch']
        if (typeof l === 'string' && l) msg.launchId = l
        for (const cb of cbs) {
          try {
            cb(msg)
          } catch (e) {
            console.error('[hook] subscriber threw', e)
          }
        }
      }
      end(200)
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const a = server.address() as { port: number; address: string }
      resolve({
        port: a.port,
        address: a.address,
        on: (cb) => void cbs.push(cb),
        answer: (url, f) => void answers.set(url, f),
        close: () => {
          server.close()
          server.closeAllConnections()
        }
      })
    })
  })
}

export function writeEndpoint(dir: string, port: number, token: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'endpoint.json'), JSON.stringify({ port, token }))
}

/** Only our own: a second Kitchen on this folder may have written its address there since. */
export function removeEndpoint(dir: string, token: string): void {
  const file = join(dir, 'endpoint.json')
  try {
    if (JSON.parse(readFileSync(file, 'utf8')).token === token) rmSync(file)
  } catch {
    // not there, or not ours to judge
  }
}
