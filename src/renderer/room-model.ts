import { AI_DAY, aiFree, aiTo, isAi } from '../shared/ais'
import type { RoomMember, RoomMessage, RoomNamed, RoomState } from '../shared/types'
import { DRAFT, HELD } from './sidebar-model'

/** What stands after the @ for each member: its name, with the handle before it when the name alone could mean something else. */
export function labels(members: RoomMember[]): Map<string, string> {
  const low = members.map((m) => m.name.toLowerCase())
  return new Map(members.map((m, i) => [m.id, low.indexOf(low[i]) !== low.lastIndexOf(low[i]) || /^(everyone|c\d+)\b/i.test(m.name) ? `${m.handle} ${m.name}` : m.name]))
}

/** Whom a text names: @everyone, a label or a handle. The longest wins, so "@Site lead" is not "Site". */
export function namedIn(text: string, members: RoomMember[]): string[] | 'everyone' {
  const names = [...[...labels(members)].map(([id, l]) => [id, l.toLowerCase()]), ...members.map((m) => [m.id, m.handle])].sort((a, b) => b[1].length - a[1].length)
  const out = new Set<string>()
  for (const m of text.toLowerCase().matchAll(/(?<![\p{L}\p{N}_.])@/gu)) {
    const rest = text.toLowerCase().slice(m.index + 1)
    const ends = (n: number): boolean => !/^[\p{L}\p{N}_]/u.test(rest.slice(n))
    if (rest.startsWith('everyone') && ends(8)) return 'everyone'
    const id = names.find(([, l]) => rest.startsWith(l) && ends(l.length))?.[0]
    if (id) out.add(id)
  }
  return [...out]
}

/** What is typed of a name before the cursor, or undefined. */
export const typedName = (before: string): string | undefined => /(?:^|[^\p{L}\p{N}_.])@([^@\n]{0,60})$/u.exec(before)?.[1].toLowerCase()

/** What Send does, said before it is pressed. `away`: chefs that cannot be reached. */
export function sendNote(to: string[] | 'everyone', members: RoomMember[], away: number): string {
  const chefs = members.filter((m) => !isAi(m.id))
  const got = to === 'everyone' ? chefs : chefs.filter((m) => to.includes(m.id))
  const ais = members.filter((m) => isAi(m.id) && to !== 'everyone' && to.includes(m.id))
  const goes = ais.map((m) => `Goes to ${aiTo(m.id)}${aiFree(m.id) ? ' (free: may be read)' : ''}${m.along?.length ? `, with what you wrote to ${m.along.join(' and ')} and the answers` : ''}.`)
  if (to === 'everyone' && chefs.length < members.length) goes.push('AIs are not asked: name them instead.')
  if (to !== 'everyone' && !got.length && !ais.length) return 'Wakes nobody. Agents see it when they read the room.'
  const now = got.filter((m) => m.reach === 'now').length
  const busy = got.filter((m) => m.reach === 'busy' || m.reach === 'helper').length
  const count = (what: string, n: number): string => (n ? `${what}: ${n}. ` : '')
  const each = got.length ? 'Each one uses a turn, and a long, old conversation may be read again in full.' : ''
  return (count('Answers now', now) + count('When they finish', busy) + count('After something from you in their terminal', got.length - now - busy) + count('Not reached', to === 'everyone' ? away : 0) + [each, ...goes].join(' ')).trim()
}

const WAIT: Partial<Record<RoomMember['reach'], string>> = {
  busy: 'It goes when it has finished what it does now.',
  question: 'It goes after you have answered its question.',
  helper: 'It goes when its helpers are done.',
  draft: DRAFT,
  start: HELD
}

/** Who was named under a message, and what came of it: one part for each outcome, and for one not woken yet, why. */
export function wakes(named: RoomMessage['named'], limit: number, members: RoomMember[] = []): { what: string; who: string }[] {
  const say: Record<RoomNamed, string> = { due: 'Will be woken', typed: 'Typed in its terminal', woken: 'Woken', read: 'Read', limit: `Not woken, today’s ${limit} are used`, paused: 'Waits for you', gone: 'Not woken', ask: '', failed: '' }
  const ai: Partial<Record<RoomNamed, string>> = { ask: 'Waits for you', typed: 'Asked, no answer yet', read: 'Answered', limit: `Not asked, today’s ${AI_DAY} are used`, gone: 'Not sent' }
  const chefs = (Object.keys(say) as RoomNamed[]).flatMap((s) => {
    const by = new Map<string, string[]>() // why it waits -> who
    for (const x of named.filter((x) => x.state === s && !x.ai)) {
      const why = (s === 'due' && WAIT[members.find((m) => m.handle === x.handle)?.reach ?? 'now']) || ''
      by.set(why, [...(by.get(why) ?? []), `${x.name} (${x.handle})`])
    }
    return [...by].map(([why, who]) => ({ what: say[s], who: who.join(', ') + (why && `. ${why}`) }))
  })
  return [...chefs, ...named.filter((x) => x.ai).map((x) => (x.state === 'failed' ? { what: `${x.name} did not answer`, who: x.why ?? '' } : { what: ai[x.state] ?? '', who: x.name }))]
}

export const PAUSE = {
  title: 'The agents have called each other 6 times without you.',
  text: 'Each answer uses your plan’s limits. Let them go on?',
  go: 'Let them continue',
  end: 'End conversation',
  ended: 'Ended. Agents wake nobody here until you write. One already woken may still answer.',
  failed: 'Could not save your answer. Try once more.'
}
export const usedToday = (s: Pick<RoomState, 'today' | 'limit'>): string => `Wake-ups by agents today: ${s.today} of ${s.limit}.`
