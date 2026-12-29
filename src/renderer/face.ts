import type { Agent } from '../shared/types'
import { COMPANY, companyOf, cookLooks, type Company } from '../shared/kitchen'

// The one looks map of the app: only ever added to, so an agent missing for one update keeps its face.
const looks = new Map<string, number>()

/** Feed every known agent; a face once given stays. */
export function updateLooks(agents: Agent[]): void {
  for (const [id, face] of cookLooks(agents, looks)) looks.set(id, face)
}
export const lookOf = (id: string): number => looks.get(id) ?? 0

const ROWS = Object.keys(COMPANY) as Company[] // faces.png: one row per company, faces 0-15 across

/** Portrait from faces.png; decorative, so always put the name beside it. */
export const faceEl = (a: Agent, size: 24 | 48 | 72): HTMLElement => portrait(lookOf(a.id), companyOf(a), size)
/** An AI of another company, for all that draws an agent: its maker's colours. */
export const aiAgent = (id: string): Agent => {
  const maker = id === 'ai:google' || id === 'ai:openai' ? id.slice(3) : id.slice('ai:or:'.length).split('/')[0]
  return { id, kind: 'freecook', model: { google: 'gemini', openai: 'gpt', 'x-ai': 'grok', anthropic: 'claude', nvidia: 'nvidia' }[maker] } as Agent
}
export const aiFace = (id: string, size: 24 | 48): HTMLElement => portrait([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 16, 0), companyOf(aiAgent(id)), size)
/** The same for someone who is no agent: a helper of the Bulletin. */
export function portrait(face: number, company: Company, size: 24 | 48 | 72): HTMLElement {
  const e = document.createElement('span')
  e.className = 'face'
  e.setAttribute('aria-hidden', 'true')
  e.style.cssText = `width:${size}px;height:${size}px;background-size:${size * 16}px auto;background-position:${-size * face}px ${-size * ROWS.indexOf(company)}px`
  return e
}

/** Company chip: the letter for the eye, the company name for screen readers. */
export function chipEl(a: Agent): HTMLElement {
  const co = companyOf(a)
  // NVIDIA has its letter but no uniform of its own: it wears the other companies' plum
  const { name, chip } = co === 'other' && /nvidia|nemotron/i.test(a.model ?? '') ? { name: 'NVIDIA', chip: 'N' } : COMPANY[co]
  const e = document.createElement('span')
  e.className = 'chip'
  e.dataset.co = co
  e.style.background = COMPANY[co].color
  e.setAttribute('role', 'img')
  e.setAttribute('aria-label', name)
  e.textContent = chip
  return e
}
