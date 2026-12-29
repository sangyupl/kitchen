// New request: what the owner writes on the Bulletin, until the chef that gets it is seen reading it. Then track.ts makes it a note.
import fs from 'node:fs'
import type { Agent, BulletinList, BulletinRequest, RequestDraft } from '../../shared/types'
import type { Message } from '../todos/delivery'
import type { createBulletin } from './track'

export const MAX_REQUEST = 2000 // the cook is shown no more of a request than this
const GONE = 'Its chef closed before this was sent.'
const UNSEEN = 'Its chef closed before it was seen reading this. Look at its log before you send it again.'
const HAS_IT = 'Its chef may already have this. Look there before you send it again.'

interface Deps {
  bulletin: Pick<ReturnType<typeof createBulletin>, 'store'>
  registry: { get(id: string): Agent | undefined; all(): Agent[] }
  chef: { send(key: string, m: Message): void; draft(pane: string): boolean; isHeld(pane: string): boolean }
  /** Starts a session with this as its first prompt; its id. */
  launch(o: { cwd: string; tab: string; prompt: string }): string
  home: string
  now?: () => number
  onChange?: () => void
}

export function createRequests({ bulletin, registry, chef, launch, home, now = Date.now, onChange = () => {} }: Deps) {
  const sends = new Map<number, number>() // request -> which send of it counts; one taken back is still in the queue for a moment
  let count = 0
  let waits = ''

  const places = (): { folder: string; project: string }[] => {
    const all = bulletin.store()?.places() ?? []
    return [...all, ...(all.some((p) => p.folder.toLowerCase() === home.toLowerCase()) ? [] : [{ folder: home, project: 'home' }])]
  }

  const requests = (): BulletinRequest[] =>
    (bulletin.store()?.requests() ?? []).map((r) => ({ ...r, ...(r.state !== 'queued' ? {} : chef.isHeld(r.agent) ? { wait: 'held' as const } : chef.draft(r.agent) ? { wait: 'draft' as const } : {}) }))

  /** Chefs that take nothing now, though they look free. */
  const waiting = (): NonNullable<BulletinList['waiting']> =>
    Object.fromEntries(registry.all().flatMap((a): [string, 'held' | 'draft'][] => (a.kind !== 'launched' || a.status === 'done' || a.status === 'failed' ? [] : chef.isHeld(a.id) ? [[a.id, 'held']] : chef.draft(a.id) ? [[a.id, 'draft']] : [])))

  function send(id: number, agent: string, text: string): void {
    const s = bulletin.store()!
    const mine = ++count
    sends.set(id, mine)
    s.sendRequest(id, 'queued', agent, now())
    chef.send(`request:${id}:${mine}`, {
      session: agent,
      text,
      stands: () => sends.get(id) === mine && s.requests().some((r) => r.id === id && r.state === 'queued'),
      done: (ok) => {
        if (sends.get(id) !== mine) return
        sends.delete(id)
        try {
          if (ok) bulletin.store()?.requestTyped(id)
          else bulletin.store()?.requestFailed(id, GONE)
        } catch (e) {
          console.error('[requests]', e) // its line in the chef's log still ends it
        }
        onChange()
      }
    })
  }

  return {
    /** Adds the requests and the folders to what the page is told. */
    list(l: BulletinList): BulletinList {
      if (!l.available) return l
      try {
        return { ...l, requests: requests(), places: places(), waiting: waiting() }
      } catch (e) {
        console.error('[requests]', e)
        return l
      }
    },
    /** `r` comes from the page: nothing in it is believed. */
    save(r: RequestDraft): { why: string; launched?: string } {
      const s = bulletin.store()
      if (!s) return { why: 'The Bulletin is unavailable. Restart Kitchen to try again.' }
      const text = typeof r?.text === 'string' ? r.text.trim() : ''
      const place = places().find((p) => p.folder === r?.folder)
      if (!text || text.length > MAX_REQUEST || !place) throw new Error('bad request')
      // Claude takes these at the start as a command, a shell line or a setting, not as words
      if (/^[/!#&?]/.test(text)) return { why: `Start with a word. Claude reads “${text[0]}” at the start as a command.` }
      if (r.id !== undefined && s.requests().find((x) => x.id === r.id)?.state !== 'kept') return { why: 'This request has changed meanwhile. Close it and look again.' }
      const to = typeof r.agent === 'string' ? registry.get(r.agent) : undefined
      const live = to && to.status !== 'done' && to.status !== 'failed'
      if (r.how === 'send' && !(live && to.kind === 'launched')) return { why: 'That chef has closed. Choose another one.' }
      if (r.how === 'copied' && !to) return { why: 'That chef has closed. Choose another one.' }
      if (r.how === 'new' && !fs.statSync(place.folder, { throwIfNoEntry: false })?.isDirectory()) return { why: `Its folder no longer exists: ${place.folder}` }
      const id = s.keepRequest({ id: r.id, text, ...place }, now())
      try {
        if (r.how === 'send') send(id, to!.id, text)
        else if (r.how === 'copied') s.sendRequest(id, 'copied', to!.id, now())
        else if (r.how === 'new') {
          const at = now()
          const launched = launch({ cwd: place.folder, tab: place.project, prompt: text })
          s.sendRequest(id, 'starting', launched, at)
          return { why: '', launched }
        }
        return { why: '' }
      } catch (e) {
        const said = String((e as Error)?.message ?? e)
        return { why: `Kept, but not sent. ${said.includes('File not found') ? 'Claude Code was not found.' : said}` }
      } finally {
        onChange()
      }
    },
    /** Not sent after all: it is the owner's again. */
    back(id: number): boolean {
      const s = bulletin.store()
      const r = s?.requests().find((x) => x.id === id)
      if (!s || !r) return false
      sends.delete(id)
      if (r.state === 'typed' || r.state === 'starting' || r.state === 'copied') s.requestFailed(id, HAS_IT) // its log may still show that it read the text
      else s.keepRequest(r, now())
      onChange()
      return true
    },
    drop(id: number): boolean {
      sends.delete(id)
      const done = !!bulletin.store()?.dropRequest(id)
      onChange()
      return done
    },
    /** This chef's process ended. What is still queued for it comes back through `done`. */
    exited(agent: string): void {
      try {
        for (const r of bulletin.store()?.requests() ?? []) if (r.agent === agent && (r.state === 'typed' || r.state === 'starting')) bulletin.store()!.requestFailed(r.id, UNSEEN)
      } catch (e) {
        console.error('[requests]', e)
      }
      onChange()
    },
    /** Every second: tells the page when the reason to wait changed. */
    tick(): void {
      try {
        const next = JSON.stringify([waiting(), sends.size ? requests().map((r) => [r.id, r.wait]) : []])
        if (next !== waits) onChange()
        waits = next
      } catch {
        /* the file is busy: next second */
      }
    }
  }
}
