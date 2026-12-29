// Kitchen shared-memory MCP server (stdio). Runs on system node via type stripping; stdout is JSON-RPC only.
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { openMemory, MEMORY_FILE } from '../src/main/memory/store.ts'
import { handleMcp } from '../src/main/memory/mcp.ts'
import { classify } from '../src/main/agents/classify.ts'

let store
try {
  store = openMemory(MEMORY_FILE)
} catch (e) {
  console.error('memory-mcp: cannot open database:', e)
  const fail = () => {
    throw new Error('Kitchen memory database could not be opened.')
  }
  store = { write: fail, search: fail, forget: fail, close() {} }
}
const ns = classify({ cwd: process.cwd() }, { launched: true, home: homedir() })
createInterface({ input: process.stdin }).on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  try {
    const out = handleMcp(msg, store, ns)
    if (out) process.stdout.write(JSON.stringify(out) + '\n')
  } catch (e) {
    console.error('memory-mcp:', e)
  }
})
