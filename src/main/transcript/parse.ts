import type { AgentEvent } from '../../shared/types'
import { classifyUser, WRAPPER } from '../../shared/user-text'

export const parseStats = { skipped: 0 }

type Obj = Record<string, any> // transcript format is undocumented: treat every field as optional

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): number => (typeof v === 'number' ? v : 0)

function resultText(c: unknown): string {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  return c.filter((b: Obj) => b?.type === 'text' && typeof b.text === 'string').map((b: Obj) => b.text).join('\n')
}

export function parseLine(line: string): AgentEvent[] {
  let r: Obj
  try {
    r = JSON.parse(line)
  } catch {
    parseStats.skipped++
    return []
  }
  if (!r || typeof r !== 'object') {
    parseStats.skipped++
    return []
  }
  const parsed = Date.parse(r.timestamp)
  const ts = Number.isNaN(parsed) ? 0 : parsed
  const out: AgentEvent[] = []
  // a message the owner typed while the agent was busy is saved as an attachment, not as a user turn
  if (r.type === 'attachment') {
    const q: Obj | undefined = r.attachment
    if (q?.type !== 'queued_command' || q.commandMode !== 'prompt' || (q.origin ?? r.origin)?.kind !== 'human') return out
    const text = str(q.prompt) ?? resultText(q.prompt)
    if (text) out.push({ kind: 'text', role: 'user', text, ts, origin: 'human', queued: true, ...(r.isMeta === true || q.isMeta === true ? { meta: true } : {}) })
    return out
  }
  if (r.type === 'system' && r.subtype === 'turn_duration') return [{ kind: 'turn_end', ts }]
  if (r.type === 'system' && r.subtype === 'local_command') return [{ kind: 'command', ts }]
  // /rename, and the title Claude gives a session by itself: both can repeat and change
  if (r.type === 'custom-title' || r.type === 'ai-title') {
    const name = str(r.type === 'ai-title' ? r.aiTitle : r.customTitle)
    return name ? [{ kind: 'name', by: r.type === 'ai-title' ? 'claude' : 'rename', name, ts }] : []
  }
  if (r.type !== 'user' && r.type !== 'assistant') return out

  if (r.cwd || r.entrypoint || r.sessionId) {
    out.push({ kind: 'meta', cwd: str(r.cwd), entrypoint: str(r.entrypoint), sessionId: str(r.sessionId), ts })
  }
  const msg: Obj | undefined = r.message
  if (!msg || r.isCompactSummary === true) return out // the compaction summary is Claude Code's, not the owner's
  const role = r.type as 'user' | 'assistant'

  const who = role === 'user' ? { ...(str(r.origin?.kind) ? { origin: r.origin.kind as string } : {}), ...(r.isMeta === true ? { meta: true } : {}) } : {}
  if (typeof msg.content === 'string') {
    out.push({ kind: 'text', role, text: msg.content, ts, ...who })
  } else if (Array.isArray(msg.content)) {
    let said: Extract<AgentEvent, { kind: 'text' }> | undefined // the record's one message
    for (const b of msg.content as Obj[]) {
      if (b?.type === 'text' && typeof b.text === 'string') {
        // system and agent blocks stay apart: joined, they would hide what the owner wrote
        // (a "human" record is all the owner's but for the wrappers, whatever the words look like)
        const own = role === 'user' && (who.origin === 'human' ? !WRAPPER.test(b.text.trim()) : classifyUser(b.text) === 'user')
        if (own && said) said.text += '\n' + b.text
        else {
          const e = { kind: 'text' as const, role, text: b.text, ts, ...who }
          out.push(e)
          if (own) said = e
        }
      }
      else if (b?.type === 'tool_use') out.push({ kind: 'tool_use', id: String(b.id ?? ''), name: String(b.name ?? ''), input: b.input, ts })
      else if (b?.type === 'tool_result')
        out.push({ kind: 'tool_result', toolUseId: String(b.tool_use_id ?? ''), text: resultText(b.content), isError: b.is_error === true, ts })
    }
  }
  // most turns end without a turn_duration line; this says it for all
  if (role === 'assistant' && msg.stop_reason === 'end_turn') out.push({ kind: 'turn_end', ts })
  const u: Obj | undefined = role === 'assistant' ? msg.usage : undefined
  if (u) {
    out.push({
      kind: 'usage',
      model: str(msg.model) ?? '',
      input: num(u.input_tokens),
      output: num(u.output_tokens),
      cacheWrite: num(u.cache_creation_input_tokens),
      cacheRead: num(u.cache_read_input_tokens),
      ts
    })
  }
  return out
}
