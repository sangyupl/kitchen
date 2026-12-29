import type { Agent } from './types'

export type Family = 'opus' | 'sonnet' | 'haiku' | 'free' | 'other'
export type Role = 'chef' | 'advisor' | 'line' | 'prep' | 'free' | 'other'

export const ROLE_NAME: Record<Role, string> = {
  chef: 'Head chef',
  advisor: 'Council advisor',
  line: 'Line cook',
  prep: 'Prep cook',
  free: 'Free cook',
  other: 'Helper'
}

export function familyOf(a: Agent): Family {
  if (a.kind === 'freecook') return 'free'
  return (
    (/opus|sonnet|haiku/i.exec(a.model ?? '')?.[0].toLowerCase() as Family | undefined) ?? 'other'
  )
}

const ROLE: Record<Family, Role> = {
  opus: 'advisor',
  sonnet: 'line',
  haiku: 'prep',
  free: 'free',
  other: 'other'
}
export const roleOf = (a: Agent, top: boolean): Role => (top ? 'chef' : ROLE[familyOf(a)])

export type Company = 'claude' | 'openai' | 'google' | 'xai' | 'other'
export const COMPANY: Record<Company, { name: string; chip: string; color: string }> = {
  claude: { name: 'Claude', chip: 'C', color: 'var(--co-claude)' },
  openai: { name: 'ChatGPT', chip: 'O', color: 'var(--co-openai)' },
  google: { name: 'Gemini', chip: 'G', color: 'var(--co-google)' },
  xai: { name: 'Grok', chip: 'X', color: 'var(--co-xai)' },
  other: { name: 'Other', chip: '?', color: 'var(--co-other)' }
}
export const HAT: Record<Role, 'toque' | 'cap' | 'scarf' | 'beret' | 'none'> = {
  chef: 'toque',
  line: 'cap',
  prep: 'scarf',
  advisor: 'beret',
  free: 'none',
  other: 'none'
}

const MODELS: [Company, RegExp][] = [
  ['claude', /claude|opus|sonnet|haiku|fable/i],
  ['openai', /gpt|codex|\bo\d\b/i],
  ['google', /gemini/i],
  ['xai', /grok/i]
]
/** By model name only. No model yet: Claude Code sessions are Claude, a free cook could be anyone. */
export function companyOf(a: Agent): Company {
  if (!a.model) return a.kind === 'freecook' ? 'other' : 'claude'
  return MODELS.find(([, re]) => re.test(a.model!))?.[0] ?? 'other'
}

/** A face 0..15 per agent: index % 8 is the head shape, 8..15 the same shapes in other colours.
 *  Pass the last result as `prev`: a face once given never changes, and newcomers take what is free in their session. */
export function cookLooks(
  agents: Agent[],
  prev: ReadonlyMap<string, number> = new Map()
): Map<string, number> {
  const byId = new Map(agents.map((a) => [a.id, a]))
  const rootOf = (a: Agent): string => {
    const seen = new Set<string>()
    let id = a.id
    for (let p = a.parentId; p && !seen.has(p); p = byId.get(p)?.parentId) seen.add((id = p))
    return id
  }
  const looks = new Map<string, number>()
  const sessions = new Map<string, number[]>() // wearers of each face, per session
  const wornIn = (a: Agent): number[] => {
    const root = rootOf(a)
    const worn = sessions.get(root) ?? new Array<number>(16).fill(0)
    sessions.set(root, worn)
    return worn
  }
  const give = (a: Agent, face: number): void => {
    wornIn(a)[face]++
    looks.set(a.id, face)
  }
  for (const a of agents) {
    const face = prev.get(a.id)
    if (face !== undefined) give(a, face)
  }
  const start = (a: Agent): number => a.startedAt ?? Number.MAX_SAFE_INTEGER
  for (const a of agents
    .filter((a) => !looks.has(a.id))
    .sort((x, y) => start(x) - start(y) || (x.id < y.id ? -1 : 1))) {
    const worn = wornIn(a)
    const hash = [...a.id].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 0)
    const shapes = Array.from({ length: 8 }, (_, i) => (hash + i) % 8)
    const others = shapes.map((s) => s + 8)
    give(
      a,
      shapes.find((s) => !worn[s] && !worn[s + 8]) ??
        [...others, ...shapes].find((f) => !worn[f]) ??
        [...shapes, ...others].reduce((best, f) => (worn[f] < worn[best] ? f : best))
    )
  }
  return looks
}
