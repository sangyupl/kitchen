import type { Agent, BulletinIssue, BulletinList, BulletinRequest } from '../shared/types'
import { ownFade } from './map-model'
import { DRAFT, HELD, type Need } from './sidebar-model'

export type Group = 'needs' | 'problem' | 'working' | 'checking' | 'waiting' | 'stopped' | 'closed'
/** The areas of the board, in order; `sign` hangs above the area, `state` is written on each note. */
export const AREAS: { group: Exclude<Group, 'closed'>; sign: string; state: string }[] = [
  { group: 'needs', sign: 'Needs you', state: 'Needs you' },
  { group: 'problem', sign: 'Problems', state: 'Problem' },
  { group: 'working', sign: 'Working', state: 'Working' },
  { group: 'checking', sign: 'Checking', state: 'Checking' },
  { group: 'waiting', sign: 'Waiting', state: 'Waiting' },
  { group: 'stopped', sign: 'For you to check', state: 'To check' }
]

/** One pinned note. A Needs you entry with no issue has only `need` and is never saved. */
export interface Note {
  key: string
  group: Group
  project: string // tab key; '' = a session Kitchen has not found
  issue?: BulletinIssue
  need?: Need
  request?: BulletinRequest // waits to be read by a chef, or to be sent
}

const newestFirst = (a: BulletinIssue, b: BulletinIssue): number => b.created - a.created || b.id - a.id

const rank = ({ verdict: v }: BulletinIssue): number => (!v ? 2 : v.answer === 'not finished' || v.answer === 'waiting' ? 0 : 1)

function areaOf(i: BulletinIssue): BulletinIssue['state'] | Group {
  if (i.checking === 'now') return 'checking'
  if (i.help?.at === 'failed' || i.help?.at === 'back') return 'needs'
  // a helper has it, or the owner may ask for one: a look of the cook that is still to come does not hide that
  if (i.help && (i.help.at !== 'none' || i.checking)) return 'problem'
  return i.checking ? 'checking' : i.back?.at === 'owner' ? 'needs' : i.back?.at === 'sent' && !i.ended ? 'working' : i.state
}

/** The open notes in area order. `needs` is the sidebar's list. */
export function boardNotes(issues: BulletinIssue[], needs: Need[], requests: BulletinRequest[] = []): Note[] {
  const open = issues.filter((i) => i.state !== 'closed').sort(newestFirst)
  const used = new Set<BulletinIssue>()
  const notes: Note[] = needs.map((need) => {
    const issue = open.find((i) => !used.has(i) && (i.agent === need.id || (!need.agent && i.session === need.id)))
    if (issue) used.add(issue)
    return { key: issue ? `i${issue.id}` : `need:${need.id}`, group: 'needs', project: issue?.project ?? need.agent?.tab ?? '', issue, need }
  })
  for (const { group } of AREAS) {
    const mine = open.filter((i) => areaOf(i) === group && !used.has(i))
    // what the cook has said something about comes first, or it lies below the board's edge
    if (group === 'stopped') mine.sort((a, b) => rank(a) - rank(b))
    notes.push(...mine.map((i): Note => ({ key: `i${i.id}`, group, project: i.project, issue: i })))
    if (group === 'waiting') notes.push(...requests.map((r): Note => ({ key: `r${r.id}`, group, project: r.project, request: r })))
  }
  return notes
}

/** What needs the owner on the board and is no entry of `needs` yet: the sidebar adds these, so both counts agree. */
export const needNotes = (issues: BulletinIssue[], needs: Need[]): Note[] => boardNotes(issues, needs).filter((n) => n.group === 'needs' && !n.need)

/** What went wrong, and how far a helper is with it. */
export function problemLine({ ended, help: h }: BulletinIssue): string {
  const what = `${ended ? 'Session ended. ' : ''}${h?.command ? `“${h.command}” ${h.times >= 3 ? `failed ${h.times} times` : 'kept failing'}` : 'A command kept failing, or the session crashed'}`
  if (!h) return what
  const then: Record<NonNullable<typeof h>['at'], string> = {
    none: h.why ?? '',
    working: 'A helper is looking into it',
    soon: 'A helper found the cause. Its chef gets the advice when it stops',
    draft: `A helper’s advice is not sent yet. ${DRAFT}`,
    held: `A helper’s advice is not sent yet. ${HELD}`,
    copy: `A helper found the cause. Copy the advice for ${ended ? 'a new' : 'its'} chef`,
    missed: 'A helper’s advice was not sent: its chef went on with something else',
    sent: h.sent === 'copied' ? 'You copied a helper’s advice' : h.unread ? `Its chef has not read a helper’s advice yet. ${DRAFT}` : 'Its chef has a helper’s advice',
    failed: h.why ? `The helper’s call failed: ${h.why}` : 'A helper looked and did not find the cause',
    back: h.sent ? 'A helper’s advice did not solve it' : 'A helper’s advice was not sent, and the command failed again'
  }
  return then[h.at] ? `${what}. ${then[h.at]}` : what
}

/** What happens to a note the cook says is not finished, when its chef was started in Kitchen; '' = nothing. */
export function backLine({ back: b }: BulletinIssue): string {
  if (!b) return ''
  if (b.at === 'owner') return 'Sent back twice and still not finished'
  const n = `(${Math.min(b.n, 2)} of 2)`
  return b.at === 'sent' ? `Sent back to its chef ${n}` : b.at === 'soon' ? `Going back to its chef ${n}` : `Waits to go back to its chef ${n}. ${b.at === 'held' ? HELD : DRAFT}`
}

/** Who can get a new request, the suggested one first. */
export interface Pick { id: string; agent?: Agent; name: string; note: string; how: 'send' | 'new' | 'copy' }
/** A free chef of this very folder started in Kitchen, else a new one. `taken`: chefs a request already waits for; `waiting`: chefs that take nothing now, though they look free. */
export function chefsFor(agents: Agent[], folder: string, taken: ReadonlySet<string>, waiting: BulletinList['waiting'] = {}, now = Date.now()): Pick[] {
  const mine = agents
    .filter((a) => (a.kind === 'launched' || a.kind === 'outside') && !a.parentId && a.tab !== 'Background' && a.cwd?.toLowerCase() === folder.toLowerCase() && a.status !== 'done' && a.status !== 'failed' && ownFade(a, now) > 0)
    .sort((a, b) => b.lastActivity - a.lastActivity)
  const crew = new Set(agents.flatMap((a) => (a.parentId && a.status === 'running' ? [a.parentId] : [])))
  const pick = (a: Agent): Pick => {
    const [how, note]: [Pick['how'], string] =
      a.kind === 'outside'
        ? ['copy', 'Runs in another terminal. Copy the message, or continue the session here first.']
        : ['send', a.status === 'needs-you' ? 'Waiting for your answer. It gets this after that.' : a.fresh ? 'Waits for your first message in its terminal. It gets this after that.' : a.status === 'running' || crew.has(a.id) ? 'Working. It gets this when it stops.' : waiting[a.id] ? `Not free yet. ${waiting[a.id] === 'held' ? HELD : DRAFT}` : taken.has(a.id) ? 'Free, but another request goes first.' : 'Free now, with this project open.']
    return { id: a.id, agent: a, name: a.title, note, how }
  }
  const free = mine.filter((a) => a.kind === 'launched' && a.status === 'idle' && !a.fresh && !crew.has(a.id) && !taken.has(a.id) && !waiting[a.id])
  const rest = mine.filter((a) => !free.includes(a))
  return [...free.map(pick), { id: 'new', name: 'New chef', note: 'Starts fresh in this project’s folder, as a session of its own.', how: 'new' }, ...rest.filter((a) => a.kind === 'launched').map(pick), ...rest.filter((a) => a.kind === 'outside').map(pick)]
}

/** Why a request waits. */
export function requestLine(r: BulletinRequest, chef?: Agent): string {
  const name = chef?.title ?? 'its chef'
  if (r.state === 'kept') return r.why || 'Not sent yet'
  if (r.state === 'copied') return `Copied. Paste it into the terminal of ${name}`
  if (r.state === 'starting') return 'A new chef starts with it. If this stays, open it: it may be asking something'
  if (r.state === 'typed') return `Sent to ${name}. If this stays, look in its terminal`
  if (r.wait) return `Not sent yet. ${r.wait === 'held' ? HELD : DRAFT}`
  if (chef?.fresh) return `Waits until ${name} has answered your first message in its terminal`
  return chef?.status === 'needs-you' ? `Waits until you have answered ${name}` : chef?.status === 'idle' ? `Goes to ${name} in a moment` : `Waits until ${name} stops`
}

/** Who closed it, and the cook's reason when it was the cook. */
export const closedLine = (i: BulletinIssue): { by: string; why: string } =>
  i.closedBy === 'cook' ? { by: 'Closed by the Bulletin cook', why: i.verdict?.why ?? '' } : { by: 'Closed by you', why: '' }

/** No word from the cook, and under For you to check. */
const plain = (n: Note): boolean => n.group === 'stopped' && !n.issue?.verdict

/** What Close all closes: the notes under For you to check that the cook said nothing about. One has its own Close. */
export function closeAll(shown: Note[]): Note[] {
  const mine = shown.filter(plain)
  return mine.length > 1 ? mine : []
}

/** Which notes changed area between two updates, plus those the owner closed. */
export function movedNotes(before: ReadonlyMap<string, Group>, now: Note[], closed: ReadonlySet<string>): { key: string; to: Group }[] {
  const at = new Map(now.map((n) => [n.key, n.group]))
  return [...before].flatMap(([key, was]) => {
    const to = at.get(key) ?? (closed.has(key) ? 'closed' : undefined)
    return to && to !== was ? [{ key, to }] : []
  })
}

/** How many notes end under the board's lower edge. */
export const below = (bottoms: number[], edge: number): number => bottoms.filter((b) => b > edge + 6).length
