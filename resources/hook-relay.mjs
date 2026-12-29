// Forwards a Claude Code hook's stdin JSON to Kitchen. Never blocks, never prints.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The global hook skips sessions Kitchen launched: they already carry their own hook.
if (process.argv.includes('--global') && (process.env.KITCHEN_SESSION || process.env.FISHBOWL_SESSION)) process.exit(0)

// A stdin that never closes must not hang Claude.
setTimeout(() => process.exit(0), 2500).unref()

try {
  // FISHBOWL_* names: sessions the old app launched keep reporting.
  let port = process.env.KITCHEN_PORT || process.env.FISHBOWL_PORT
  let token = process.env.KITCHEN_TOKEN || process.env.FISHBOWL_TOKEN
  if (!port || !token) {
    let appData = process.env.KITCHEN_DIR
    if (!appData) {
      const root = process.env.APPDATA || ''
      // packaged builds do not ship src/, so fall back to the plain folder name
      const dataDir = await import('../src/shared/data-dir.mjs').then((m) => m.dataDir, () => (r) => join(r, 'Kitchen'))
      appData = dataDir(root)
    }
    ;({ port, token } = JSON.parse(readFileSync(join(appData, 'endpoint.json'), 'utf8')))
  }
  const chunks = []
  for await (const c of process.stdin) chunks.push(c)
  await fetch(`http://127.0.0.1:${port}/hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-kitchen-token': String(token), 'x-kitchen-launch': process.env.KITCHEN_SESSION || process.env.FISHBOWL_SESSION || '' },
    body: Buffer.concat(chunks),
    signal: AbortSignal.timeout(2000)
  })
} catch {
  // a hook must never fail Claude
}
process.exit(0)
