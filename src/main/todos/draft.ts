// What the owner may have left unsent in a terminal, judged from the keys typed there: Kitchen cannot see the box itself.
// Unsure means "there may be something": a delivery then waits, and says why.

/**
 * `text`: what is in the box, null = unknown but maybe something. `entered`: when Enter was pressed on it and nothing typed since.
 * `away`: the keys may go somewhere else than the box (agent view, transcript, a row below it), so Ctrl+C there clears nothing.
 * `pasted`: a paste and nothing after it that could have taken it away, so the box is not empty.
 * `sent`: Kitchen pressed Enter on its own `text` `at` then; `after` is the box as it is if that sent it.
 */
export type Box = { text: string | null; entered: number; away?: boolean; pasted?: boolean; sent?: { at: number; text: string; after: Box } }
export const EMPTY: Box = { text: '', entered: 0 }

// not typed by anyone: focus and mouse reports, and xterm's own answers to the program
const REPORTS = /\x1b\[(?:[IO]|<[\d;]+[Mm]|M[^]{3}|[?>=]?[\d;]*[cn]|\??[\d;]+R|[\d;]+t|\??[\d;]*\$y|\?\d*u)|\x1b[\]P_^][^]*?(?:\x1b\\|\x07)/g
const KEY = /\x1b\[[\d;]*[ -/]*[@-~]|\x1bO[^]|\x1b[^]?|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f]+/g
// Only keys known to change nothing: Shift+Tab, page up and down, Ctrl+L, Ctrl+T. Not Ctrl+O (transcript) or Left (agent view of an empty box).
const HARMLESS = /^(?:\x1b\[(?:Z|[56]~)|[\x0c\x14])$/
// These may fill the box, or change it, but stay in it: up, right, Home, End, Delete, Tab, Esc, Ctrl+V, Alt+V (a picture), Ctrl+A, E, K, W; and Left when there is text
const STAYS = /^(?:\x1b(?:[[O][ACHF]|\[3~|v)?|[\t\x16\x01\x05\x0b\x17])$/
export const LEFT = /^\x1b[[O]D$/
const IN_MENU = /^(?:\x1b(?:[[O][ABC])?|[1-9\x7f])$/ // the rest may come after a command that opened none
// Tried with Claude Code 2.1.357: Ctrl+C takes the text but not the shell mode of a "!", and what comes next runs as a command.
// A Backspace in the empty box ends that mode. Pasted or earlier text may have begun with a "!" too.
const SHELL: Box = { text: '!', entered: 0 }
const emptied = (text: string): Box => (text.startsWith('!') ? SHELL : EMPTY)
const RESTORE_MS = 3000 // Ctrl+C this soon after Enter can bring the sent text back

/** `idle`: the agent waits at its box, so no question is open and nothing can be stopped. `cols`: the terminal's width. */
export function press(box: Box, data: string, idle: boolean, cols: number, now: number): Box {
  const next = keysIn(box, data, idle, cols, now)
  // Ctrl+C soon after Kitchen's Enter can bring its text back, though its line is in the transcript
  if (box.sent && data.includes('\x03') && now - box.sent.at <= RESTORE_MS) return next.sent ? { ...next, sent: undefined } : next
  return box.sent ? { ...next, sent: { ...box.sent, after: keysIn(box.sent.after, data, idle, cols, now) } } : next
}

function keysIn(box: Box, data: string, idle: boolean, cols: number, now: number): Box {
  if (data.includes('\x1b[200~')) return { text: null, entered: 0, away: box.away, pasted: !data.includes('\x1b[200~\x1b[201~') }
  for (const [k] of data.replace(REPORTS, '').matchAll(KEY)) box = one(box, k, idle, cols, now)
  return box
}

function one(b: Box, k: string, idle: boolean, cols: number, now: number): Box {
  const { text, entered, away } = b
  const unsure: Box = { text: null, entered: 0, away }
  if (HARMLESS.test(k) || (b.pasted && LEFT.test(k))) return b
  if (k === '\x03') return !idle || away || now - entered <= RESTORE_MS ? unsure : text === null ? SHELL : emptied(text)
  if (k === '\r') {
    if (text === '') return EMPTY
    // Claude's own reading: a backslash before Enter is a new line. Everything else is over only once wrote() hears of it.
    return text?.endsWith('\\') ? { text: text + '\n', entered: 0 } : { text, entered: now, away }
  }
  // Enter on a command may have opened a menu, which takes the keys until its line is in the transcript: one newer than the last key
  const menu = !!entered && !!text?.startsWith('/')
  if (menu && (idle || k !== '\x1b') && /^(?:[\x00-\x1f\x7f]|[1-9]$)/.test(k)) return { text, entered: now, away: away || !IN_MENU.test(k) }
  if (k === '\n' || k === '\x1b\r' || !/^[\x00-\x1f\x7f]/.test(k)) {
    if (/^[1-9]$/.test(k) && text === '' && !idle) return b // the answer to a question
    return text === null || entered ? unsure : { text: text + (k === '\x1b\r' ? '\n' : k), entered: 0 }
  }
  if (text === null && /[\x7f\x15]/.test(k)) return { ...b, pasted: false } // it may have taken the whole paste
  if (k === '\x7f') return entered || !text ? b : { text: Array.from(text).slice(0, -1).join(''), entered: 0 }
  // Ctrl+U takes one screen line
  if (k === '\x15') return text && !entered && !text.includes('\n') && Buffer.byteLength(text) < cols - 10 ? (text === '!' ? EMPTY : emptied(text)) : b
  if (STAYS.test(k) || (text && LEFT.test(k)) || (!idle && /^\x1b[[O]B$/.test(k))) return unsure // down: through the answers of a question
  return { ...unsure, away: true }
}

/** The transcript holds something the owner sent at `time`: after an Enter with nothing typed since, the box is empty. */
export const wrote = (b: Box, time: number): Box => (b.entered && time >= b.entered && !/^\/(rewind|checkpoint)\b/.test(b.text ?? '') ? EMPTY : b)
