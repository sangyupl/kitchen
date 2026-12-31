import fs from 'node:fs'
import path from 'node:path'
import { dataDir } from '../shared/data-dir.mjs'
import type { KitchenConfig } from '../shared/types'

export type { KitchenConfig }

export const DEFAULT_CONFIG: KitchenConfig = {
  freeCookProfiles: [],
  theme: 'black',
  accent: '#e9a820',
  uiFont: 'Chakra Petch',
  uiFontSize: 14,
  paneFontSize: 13,
  density: 'comfortable',
  maxPanes: 8,
  notifyNeedsYou: true,
  flashTaskbar: true,
  notifyBackgroundFail: true,
  summaries: false,
  everyoneRoom: false,
  bulletinCook: false,
  bulletinCookSince: 0,
  helpers: false,
  homeFolder: '',
  roomWakes: 10,
  quietHours: false,
  quietFrom: '22:00',
  quietTo: '07:00',
  showAutoMemory: false
}

export const CONFIG_FILE =
  process.env.KITCHEN_CONFIG_FILE ?? path.join(dataDir(process.env.APPDATA ?? ''), 'config.json')

const inRange = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isFolder = (x: unknown): x is string =>
  typeof x === 'string' && x.trim() !== '' && x.length <= 260 && path.win32.isAbsolute(x) && !/^[\\/]{2}/.test(x) && !/[\0\r\n]/.test(x)
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const SAFE_FONT = /^[A-Za-z0-9 ._-]{1,64}$/ // no quotes/semicolons: the name goes into a CSS font-family

// Validate every field of `patch` (untrusted: disk or renderer); bad or missing fields keep `base`.
export function mergeConfig(base: KitchenConfig, patch: unknown): KitchenConfig {
  const p = (typeof patch === 'object' && patch !== null ? patch : {}) as Record<string, unknown>
  const out: KitchenConfig = { ...base }
  if (Array.isArray(p.freeCookProfiles))
    out.freeCookProfiles = [
      ...new Set(
        p.freeCookProfiles.filter(isFolder)
      )
    ].slice(0, 20)
  if (p.theme === 'black' || p.theme === 'grey') out.theme = p.theme
  if (typeof p.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.accent)) out.accent = p.accent.toLowerCase()
  if (typeof p.uiFont === 'string' && SAFE_FONT.test(p.uiFont.trim())) out.uiFont = p.uiFont.trim()
  if (inRange(p.uiFontSize, 12, 16)) out.uiFontSize = p.uiFontSize
  if (inRange(p.paneFontSize, 11, 18)) out.paneFontSize = p.paneFontSize
  if (p.density === 'comfortable' || p.density === 'compact') out.density = p.density
  if (inRange(p.maxPanes, 2, 16)) out.maxPanes = p.maxPanes
  for (const k of ['notifyNeedsYou', 'flashTaskbar', 'notifyBackgroundFail', 'quietHours', 'summaries', 'everyoneRoom', 'showAutoMemory', 'bulletinCook', 'helpers'] as const)
    if (isBool(p[k])) out[k] = p[k]
  if (p.homeFolder === '' || isFolder(p.homeFolder)) out.homeFolder = p.homeFolder
  if (inRange(p.roomWakes, 0, 50)) out.roomWakes = p.roomWakes
  if (inRange(p.bulletinCookSince, 0, Number.MAX_SAFE_INTEGER)) out.bulletinCookSince = p.bulletinCookSince
  for (const k of ['quietFrom', 'quietTo'] as const) if (typeof p[k] === 'string' && TIME.test(p[k])) out[k] = p[k]
  return out
}

export const readRaw = (file: string): Record<string, unknown> => {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    return typeof j === 'object' && j !== null && !Array.isArray(j) ? j : {}
  } catch {
    return {} // missing or invalid: use defaults
  }
}

// A saved file stores every value, so until it carries the `looks` marker the old defaults in it were never chosen.
const LOOKS = 2
const OLD_LOOKS = { accent: '#d97757', uiFont: 'Segoe UI', uiFontSize: 13 }

export function loadConfig(file = CONFIG_FILE): KitchenConfig {
  const raw = readRaw(file)
  if (raw.looks !== LOOKS) for (const [k, v] of Object.entries(OLD_LOOKS)) if (raw[k] === v) delete raw[k]
  return mergeConfig(DEFAULT_CONFIG, raw)
}

// Validate `patch` over the current config, keep unknown keys already in the file, write atomically.
export function saveConfig(patch: unknown, file = CONFIG_FILE): KitchenConfig {
  const before = loadConfig(file)
  const next = mergeConfig(before, patch)
  // never taken from the patch: only turning the cook on moves it
  next.bulletinCookSince = next.bulletinCook && !before.bulletinCook ? Date.now() : before.bulletinCookSince
  const tmp = `${file}.${process.pid}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  try {
    fs.writeFileSync(tmp, JSON.stringify({ ...readRaw(file), ...next, looks: LOOKS }, null, 2))
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
  return next
}

// Detect only (never installs): are Kitchen's hooks in the user's global Claude settings?
export function globalHooksInstalled(settingsFile: string): boolean {
  return JSON.stringify(readRaw(settingsFile).hooks ?? {}).includes('hook-relay')
}

// Claude Code's folder for the memory of sessions started in the home folder.
export const autoMemoryDir = (home: string): string =>
  path.join(home, '.claude', 'projects', home.replace(/[:\\/]/g, '-'), 'memory')

export const watchRootDirs = (home: string, cfg: Pick<KitchenConfig, 'freeCookProfiles'>): string[] => [
  path.join(home, '.claude', 'projects'),
  ...cfg.freeCookProfiles.map((p) => path.join(p, 'projects'))
]
