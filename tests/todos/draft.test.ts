import { describe, it, expect } from 'vitest'
import { EMPTY, press, wrote, type Box } from '../../src/main/todos/draft'

let now = 1_000_000
/** Types the keys one after the other; true = there may be something in the box. */
const box = (keys: string[], idle = true, from: Box = EMPTY): Box => keys.reduce((b, k) => press(b, k, idle, 100, (now += 5000)), from)
const draft = (keys: string[], idle = true): boolean => box(keys, idle).text !== ''

describe('what the owner may have left in the box', () => {
  it.each<[string, string[]]>([
    ['nothing typed', []],
    ['focus, mouse and xterm’s own answers', ['\x1b[I', '\x1b[O', '\x1b[<0;12;5M', '\x1b[<0;12;5m', '\x1b[M !!', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[12;40R', '\x1b[0n', '\x1b[?2026;2$y', '\x1b]11;rgb:1717/1111/0e0e\x1b\\', '\x1bP>|xterm\x1b\\']],
    ['typed and taken back', ['a', 'b', '\x7f', '\x7f', '\x7f']],
    ['Ctrl+U', ['h', 'i', '\x15']],
    ['Ctrl+C', ['h', 'i', '\x03']],
    ['Shift+Tab, page keys', ['\x1b[Z', '\x1b[5~', '\x1b[6~']],
    ['a paste, moved in and edited, then Ctrl+C, Backspace', ['\x1b[200~hello\x1b[201~', '\x1b[D', '\x1b[H', '\x1b[3~', '\x03', '\x7f']],
    ['an earlier message, Ctrl+C, Backspace', ['\x1b[A', '\x03', '\x7f']],
    ['shell mode, ended by a Backspace or Ctrl+U in the empty box', ['!', 'l', '\x03', '\x7f', '!', 'l', '\x15', '\x15']]
  ])('empty: %s', (_, keys) => expect(draft(keys)).toBe(false))

  it.each<[string, string[]]>([
    ['text', ['h', 'i']],
    ['one letter left', ['h', 'i', '\x7f']],
    ['text with a report behind it', ['h', '\x1b[O']],
    ['a paste', ['\x1b[200~hello\x1b[201~']],
    ['an earlier message', ['\x1b[A']],
    ['a suggestion taken over', ['\t']],
    ['Backspace after the cursor moved', ['a', '\x1b[D', '\x7f']],
    ['Ctrl+U on more than one line', ['a', '\n', 'b', '\x15']],
    ['Ctrl+U below a Shift+Enter', ['a', '\x1b\r', 'b', '\x15']],
    ['Ctrl+U on a wrapped line', ['x'.repeat(120), '\x15']],
    ['a backslash before Enter', ['a\\', '\r']],
    ['Esc on text', ['h', '\x1b']],
    ['Esc twice, then Enter: an earlier message comes back', ['\x1b', '\x1b', '\r']],
    ['a key nobody knows', ['\x1b[99~']],
    ['Left after a paste that may be gone', ['\x1b[200~x\x1b[201~', '\x17', '\x1b[D', '\x03', '\x7f']],
    ['the same after a Backspace', ['\x1b[200~x\x1b[201~', '\x7f', '\x1b[D', '\x03', '\x7f']],
    ['Left: agent view', ['\x1b[D']],
    ['Ctrl+C in agent view', ['\x1b[D', '\x03', '\x03']],
    ['Ctrl+O: the transcript, with or without text below it', ['\x0f']],
    ['Ctrl+C there', ['h', '\x0f', '\x03']],
    ['shell mode after Ctrl+U', ['!', 'l', 's', '\x15']],
    ['shell mode after Ctrl+C', ['!', 'l', 's', '\x03']],
    ['Ctrl+C on an earlier message or a paste: it may have been a shell command', ['\x1b[A', '\x03']],
    ['Down, then Enter: a row below the box', ['\x1b[B', '\r']],
    ['one Esc: a second one opens a list', ['\x1b']],
    ['Alt+V: a picture may be in the box', ['\x1bv']]
  ])('maybe something: %s', (_, keys) => expect(draft(keys)).toBe(true))

  it('nothing but a sent message ends the doubt about agent view', () => {
    const b = box(['\x1b[D', '\x1b', 'g', 'o', '\r'])
    expect(wrote(b, now + 50).text).toBe('')
    // a command that opened no menu, then Left: its line is older than that key
    const c = box(['/skill', '\r'])
    const line = now + 50
    expect(wrote(box(['\x1b[D', '\x03'], true, c), line).text).not.toBe('')
  })

  it('Enter is believed once the transcript has the message', () => {
    const sent = box(['f', 'i', 'x', '\r'])
    expect(sent.text).not.toBe('') // it may have picked a file name, or answered a question above the text
    expect(wrote(sent, now - 1).text).not.toBe('') // an older line
    expect(wrote(sent, now + 50).text).toBe('')
    expect(wrote(box(['n'], true, sent), now + 50).text).not.toBe('') // the owner typed on
    expect(wrote(box(['/model', '\r', '\x1b[B', '2', '\r']), now + 50).text).toBe('') // a menu
    expect(wrote(box(['/rewind', '\r', '\r']), now + 50).text).not.toBe('')
  })

  it('while the agent works: a digit answers a question, Esc and Ctrl+C can bring text back', () => {
    expect(draft(['1'], false)).toBe(false)
    expect(draft(['1', '0', ' '], false)).toBe(true)
    expect(draft(['\x1b'], false)).toBe(true)
    expect(draft(['\x03'], false)).toBe(true)
    const answered = box(['\x1b[B', '\r'], false)
    expect(answered.text).not.toBe('')
    expect(box(['\x03', '\x7f'], true, answered).text).toBe('')
  })
})
