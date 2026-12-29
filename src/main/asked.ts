import { classifyUser } from '../shared/user-text'
import type { AgentEvent } from '../shared/types'

const MAX = 3000

/** The owner's real prompts per agent, kept as long as main keeps that agent's history. */
export class Asked {
  private m = new Map<string, { first: string; last: string[] }>()

  note(id: string, evs: AgentEvent[]): void {
    for (const e of evs) {
      if (e.kind !== 'text' || e.role !== 'user' || classifyUser(e.text) !== 'user') continue
      const q = this.m.get(id) ?? { first: e.text.slice(0, MAX), last: [] }
      this.m.set(id, { first: q.first, last: [...q.last, e.text.slice(0, MAX)].slice(-3) })
    }
  }

  /** A subagent's task is its first prompt, anyone else's the last 3. */
  lead(id: string, subagent: boolean): string[] {
    const q = this.m.get(id)
    return subagent ? (q?.first ? [q.first] : []) : (q?.last ?? [])
  }

  /** /clear or /resume: the launched id takes the new session's prompts (none if it has none), nothing from before. */
  adopt(id: string, launchId: string, dropId: boolean): void {
    const q = this.m.get(id)
    q ? this.m.set(launchId, q) : this.m.delete(launchId)
    if (dropId) this.m.delete(id)
  }
}
