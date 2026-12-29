// The AIs of other companies in the Everyone room. All that is shown about one follows from its id:
// 'ai:google', 'ai:openai', or 'ai:or:<maker>/<model>' for one that is asked through OpenRouter.
export const AI_DAY = 30 // answers of one AI in a day
export const AI_FREE = 'Free: may be read or used for training. Send nothing private.'

const MAKER: Record<string, string> = { openai: 'OpenAI', google: 'Google', 'x-ai': 'xAI', nvidia: 'NVIDIA', 'meta-llama': 'Meta', deepseek: 'DeepSeek', mistralai: 'Mistral', qwen: 'Qwen' }
export const isAi = (id: string): boolean => id.startsWith('ai:')
export const aiHandle = (id: string): string => (id === 'ai:google' ? 'gemini' : id === 'ai:openai' ? 'chatgpt' : id.slice(id.lastIndexOf('/') + 1).replace(/:free$/, '').toLowerCase())
/** Where a text for it goes. */
export function aiTo(id: string): string {
  if (id === 'ai:google') return 'Google'
  if (id === 'ai:openai') return 'OpenAI'
  const maker = id.slice('ai:or:'.length).split('/')[0]
  return `OpenRouter and ${MAKER[maker] ?? maker}`
}
export const aiFree = (id: string): boolean => id === 'ai:google' || id.endsWith(':free')
