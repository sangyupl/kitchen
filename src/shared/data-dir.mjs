import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// Returns KITCHEN_DIR, else <appData>/Kitchen; first run copies the old Fishbowl folder (not endpoint.json) and leaves it untouched.
export function dataDir(appData) {
  if (process.env.KITCHEN_DIR) return process.env.KITCHEN_DIR // a second copy's own folder; agents inherit APPDATA, so that cannot be moved
  const dir = join(appData, 'Kitchen')
  const old = join(appData, 'Fishbowl')
  if (!existsSync(dir) && existsSync(old)) {
    try { cpSync(old, dir, { recursive: true, filter: (src) => !src.endsWith('endpoint.json') }) } catch { /* a failed copy must not stop startup */ }
  }
  return dir
}
