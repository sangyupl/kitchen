// What the direct messages and the Everyone room draw alike.
import { getAgents } from './panels'
import { button, el as make } from './left-column'
import { aiFace, faceEl } from './face'
import { isAi } from '../shared/ais'
import { BACKGROUND } from './grid-layout'
import { icon } from './icons'
import type { Agent } from '../shared/types'

const LONG = 1200 // letters, or lines, of one message shown before "Show all"
const LINES = 16

export function bellEl(text: string): HTMLElement {
  const b = make('span', 'c-bell')
  b.title = text
  b.append(icon('bell'), make('span', 'sr', text))
  return b
}
export const live = (a: Agent | undefined): a is Agent => !!a && a.status !== 'done' && a.status !== 'failed'
export const isChef = (a: Agent | undefined): a is Agent => !!a && (a.kind === 'launched' || a.kind === 'outside') && !a.parentId && a.tab !== BACKGROUND
const clock = (t: number): string => {
  const d = new Date(t)
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`
}
export function timeEl(at: number): HTMLTimeElement {
  const t = make('time', '', clock(at))
  t.dateTime = new Date(at).toISOString()
  return t
}
export const picture = (id: string | undefined, size: 24 | 48 = 24): HTMLElement => {
  const a = id === undefined ? undefined : getAgents().get(id)
  if (a) return faceEl(a, size)
  if (id && isAi(id)) return aiFace(id, size)
  const e = make('span', `face c-face${size === 48 ? ' big' : ''}`, id === undefined ? '' : '?') // no cook drawn for one Kitchen does not know
  e.setAttribute('aria-hidden', 'true')
  if (id === undefined) e.append(icon('user'))
  return e
}
/** A message's words, always set as text and never as markup; a long one is cut, with a button that calls `turn`. */
export function wordsEl(text: string, open: boolean, turn: () => void): HTMLElement[] {
  const lines = text.split('\n')
  const isLong = text.length > LONG || lines.length > LINES
  const tx = make('p', 'tx', !isLong || open ? text : lines.slice(0, LINES).join('\n').slice(0, LONG).trimEnd() + '…')
  tx.dir = 'auto'
  if (!isLong) return [tx]
  const more = button('btn plain c-more', open ? 'Show less' : `Show all, ${text.length.toLocaleString()} letters`, turn)
  more.setAttribute('aria-expanded', String(open))
  return [tx, more]
}
