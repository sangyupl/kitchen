// What a shell command does, for the cook's list. Every command counts as a change unless all of it is known not to be one.
// Commands are agents' text and run in the main process: scanned once, and no pattern here may backtrack without bound.

// A test run is a test program at the start of a part of the command, so `git commit -m "add test"` is none.
const WORD = String.raw`(?:t|test|tests|typecheck|lint|check|build)(?![\w-])`
const PREFIX = String.raw`^(?:[&(]\s*)?(?:(?:\w+=\S*|\$env:\w+\s*=\s*\S+)\s+)*(?:(?:npx(?:\s+-{1,2}\w[\w-]*)*|bunx|sudo|nohup|time|timeout\s+\S+|poetry run|uv run|bundle exec|pnpm exec|cmd\s+\/c|(?:powershell|pwsh)(?:\.exe)?(?:\s+-NoProfile)?\s+-c(?:ommand)?|cross-env(?:\s+\w+=\S*)+)\s+["']?)*`
const PROGRAM = [
  String.raw`(?:vitest|jest|pytest|mocha|playwright|unittest|ctest|tsc|eslint|rspec|phpunit|tox|mypy)(?:\.cmd|\.exe)?(?![\w.-])`,
  String.raw`(?:python3?|py)\s+-m\s+(?:pytest|unittest|mypy)\b`,
  String.raw`(?:python3?|py)\s+(?:[^\s"']*[\\/])?manage\.py\s+test\b`,
  // options may stand between a program and its test word
  String.raw`(?:npm|pnpm|yarn|bun)(?:\.cmd)?(?:\s+workspace\s+\S+|\s+-\S+(?:\s+(?!(?:run\s|${WORD}))[^-\s]\S*)?)*\s+(?:run\s+)?${WORD}`,
  String.raw`(?:cargo|go|dotnet|gradle|gradlew|mvn|make|deno)(?:\.bat|\.exe)?(?:\s+-\S+(?:\s+(?!(?:test|check|build|clippy)\b)[^-\s]\S*)?)*\s+(?:test|check|build|clippy)\b`,
  String.raw`ruff\s+check\b`,
  String.raw`node\s+--test\b`,
  String.raw`(?:node|python3?|py|bash|sh)\s+(?:-(?![cep]\b|-eval)[\w-]+\s+)*(?:[^\s"']*[\\/])?(?:(?:test|run_?tests?)[\w.-]*|[\w.-]*[._-](?:test|spec)\.\w+)(?![\w\\/])`,
  String.raw`[^\s"']*test[^\s"'\\/]*\.(?:sh|ps1)\b`
].join('|')
const RUNNER = new RegExp(PREFIX + String.raw`(?:[^\s"']*[\\/])?(?:${PROGRAM})`, 'i')
const LOOKED_AT = 2000 // of each part, for the test program's name

const READER = /^(?:\[\[?|test|cut|tr|nl|tac|column|basename|dirname|date|stat|file|du|df|ps|tasklist|printf|jq|ls|dir|cat|type|head|tail|grep|egrep|rg|find|wc|diff|pwd|cd|echo|true|which|sleep|sort|Get-\w+|Select-String|Select-Object|Where-Object|Sort-Object|Measure-Object|Format-\w+|Out-String|Out-Null|Set-Location|Push-Location|Pop-Location)(?=\s|$)/i
const GIT_READS = /^git(?:\s+(?:-C\s+(?:"[^"]*"|'[^']*'|[^\s"']+)|--no-pager))*\s+(?:status|diff|log|show|add|commit|push|ls-remote|rev-parse|ls-files|check-ignore|fetch|blame)(?=\s|$)/
// only p addresses, numbers or /regex/
const ADDRESS = String.raw`(?:\d+|\$|\/(?:[^\/\\]|\\.)*\/)`
const PRINT = String.raw`${ADDRESS}(?:,\+?${ADDRESS})?p`
const SED_PRINTS = new RegExp(String.raw`^sed\s+-n\s+["']?${PRINT}(?:\s*;\s*${PRINT})*["']?(?:\s+[^-\s]\S*)*$`)
// forms of these that write no file of the project
const OTHER_READS = [
  /^uniq(?:\s+-\S+(?:\s+\d+)?)*(?:\s+[^-\s]\S*)?$/, // a second file name is where it writes
  /^git(?:\s+-C\s+(?:"[^"]*"|\S+))?\s+(?:branch(?:\s+(?:-a|-v|-vv|-av|--all|--verbose|--list|--show-current))*|(?:checkout\s+-b|switch\s+-c)\s+[^-\s]\S*)$/,
  /^gh\s+(?:pr\s+(?:view|list|checks|diff|create)|run\s+(?:view|list|watch))(?=\s|$)/,
  /^(?:node\s+(?:-v|--version)$|npm\s+(?:ls|list|view|outdated)(?=\s|$))/
]
const ASSIGNS = /^(?:(?:\w+=\S*|\$env:\w+\s*=\s*\S+)(?:\s+|$))+$/
const READER_WRITES = /^find\b.*\s-(delete|exec|execdir|ok|okdir|fprint\w*|fls)\b|^(git|diff)\b.*\s--output\b|^sort\b.*\s(-[a-zA-Z]*o|--output)|^rg\b.*\s--pre\b|^file\b.*\s(-C|--compile)\b/
const CAPTURES = /^(tee|Tee-Object|Out-File)(?=\s|$)/i // behind a test: keeps its output
const FIXES = /\s(--fix[\w-]*|--write|--update[\w-]*|--snapshot-update|-u|-w)(?=[\s="']|$)/

/** Notes, not code: a change to one does not outdate a test run. */
export const isDoc = (file: string): boolean => {
  const name = file.split(/[\\/]/).pop()!
  return /^[^$*?{}`]*\.(md|txt)$/i.test(name) && !/^(CMakeLists|requirements|constraints)/i.test(name)
}
const TARGET = /^(?:"[^"\n]*"|'[^'\n]*'|[^\s;|&()<>"']+)/
const NOWHERE = /^(\/dev\/null|\$null|nul)$/i

/** Here-documents and here-strings are data, not commands. */
function dropData(command: string): string {
  const lines = command.split('\n')
  const last = new Map(lines.map((l, i) => [l.trim(), i]))
  const closes = { "'@": -1, '"@': -1 }
  lines.forEach((l, i) => {
    const two = l.slice(0, 2)
    if (two === "'@" || two === '"@') closes[two] = i
  })
  const out: string[] = []
  const waiting: string[] = [] // here-document tags still open
  let here: "'@" | '"@' | undefined
  lines.forEach((line, i) => {
    if (here) {
      if (line.startsWith(here)) ((out[out.length - 1] += line.slice(2)), (here = undefined)) // the command goes on where it began
      return
    }
    if (waiting.length) {
      if (line.trim() === waiting[0]) waiting.shift()
      return
    }
    for (const m of line.matchAll(/<<-?[ \t]*(['"]?)([\w.-]+)\1/g)) if ((last.get(m[2]) ?? -1) > i) waiting.push(m[2])
    const open = /@['"](?=[ \t\r]*$)/.exec(line)
    const end = open ? (`${open[0][1]}@` as "'@" | '"@') : undefined
    if (end && closes[end] > i) (out.push(line.slice(0, open!.index) + "''"), (here = end))
    else out.push(line)
  })
  // the usual way to write a commit message: what is left of the quoted here-document is only text
  return out.join('\n').replace(/\$\(cat[ \t]+<<-?[ \t]*(['"])[\w.-]+\1\s*\)/g, '')
}

type Part = { text: string; redirects: boolean; doc: boolean; inner: boolean } // to a file; to a text document; runs something inside itself

/** The command as pipelines of parts, split only outside quotes. */
function split(command: string, powershell: boolean): { pipes: Part[][]; open: boolean } {
  const pipes: Part[][] = [[]]
  let text = ''
  let redirects = false
  let doc = false
  let inner = false
  let quote = ''
  const end = (newPipe: boolean): void => {
    if (text.trim()) pipes.at(-1)!.push({ text: text.trim().replace(/\s\d$/, ''), redirects, doc, inner })
    text = ''
    redirects = doc = inner = false
    if (newPipe && pipes.at(-1)!.length) pipes.push([])
  }
  const escape = powershell ? '`' : '\\'
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    const next = command[i + 1] ?? ''
    // only what can change where a quote or a part ends
    if (c === escape && (next === '"' || next === "'" || next === '\n' || next === escape) && quote !== "'") {
      text += c + next
      i++
      continue
    }
    if (quote !== "'" && ((c === '$' && next === '(') || (!powershell && c === '`'))) inner = true
    if (quote) {
      text += c
      if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      text += c
    } else if (c === '#' && (i === 0 || /\s/.test(command[i - 1]))) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++
    } else if (c === '>') {
      if (next === '>') i++
      if (command[i + 1] === '&' && /\d/.test(command[i + 2] ?? '')) {
        i += 2
        continue
      }
      let j = i + 1
      while (command[j] === ' ' || command[j] === '&') j++
      const target = TARGET.exec(command.slice(j, j + 300))?.[0] ?? ''
      const whole = /^$|[\s;|&)]/.test(command[j + target.length] ?? '')
      const name = target.replace(/^["']|["']$/g, '')
      if (whole && NOWHERE.test(target)) i = j + target.length - 1
      else if (whole && !/`|\$\(/.test(name) && isDoc(name)) (doc = true), (i = j + target.length - 1)
      else (redirects = true), (text += ' >')
    } else if (c === '<' && next === '(') {
      inner = true
      text += c
    } else if (c === '|' && next !== '|') end(false)
    else if (c === ';' || c === '\n' || c === '|' || (c === '&' && next !== '>')) {
      end(true)
      if (next === c && c !== '\n') i++
    } else text += c
  }
  end(true)
  return { pipes: pipes.filter((p) => p.length), open: quote !== '' }
}

const isTest = (s: string): boolean => {
  const start = s.slice(0, LOOKED_AT)
  // a command handed over in quotes is a test only if there is nothing else in it
  return RUNNER.test(start) && !(/-c(ommand)?\s+["']|cmd\s+\/c\s+["']/i.test(start) && /[;&|<>]/.test(s))
}

function reads(part: Part, powershell: boolean): boolean {
  if (part.redirects || part.inner) return false
  // PowerShell writes a bare text to the file it is sent to
  if (ASSIGNS.test(part.text) || (powershell && part.doc && /^("[^"]*"|'[^']*')$/.test(part.text))) return true
  const s = part.text.replace(/^(?:\w+=\S*\s+)+/, '').replace(/^timeout\s+\d+\w?\s+/, '')
  // a script block or an inner call handed to a cmdlet can do anything
  if ((powershell || /^\w+-\w+/.test(s)) && /[{(]/.test(s.replace(/"[^"]*"|'[^']*'/g, ''))) return false
  return (READER.test(s) || GIT_READS.test(s) || SED_PRINTS.test(s) || OTHER_READS.some((r) => r.test(s))) && !READER_WRITES.test(s)
}

const CD = /^[({]?\s*(?:cd|chdir|pushd|sl|Set-Location|Push-Location)\s+(?:\/d\s+|-(?:Literal)?Path\s+)?(.+)$/i

/**
 * The test a command runs, and whether it may change files before that or after. No test: any change is `late`.
 * `doc`: it writes into a text document, which is in neither. The test's name begins with the folder it was moved to.
 */
export function commandDoes(command: string, powershell: boolean): { test?: string; early: boolean; late: boolean; doc: boolean } {
  const { pipes, open } = split(dropData(command), powershell)
  let folder = ''
  const runs = pipes.map((parts) => {
    const moved = CD.exec(parts[0].text)?.[1]
    if (moved) {
      const to = moved.slice(0, LOOKED_AT).replace(/ >.*$/, '').replace(/["']/g, '').replace(/\s+/g, ' ').replace(/[\\/]+$/, '')
      folder = folder && !/^([\\/~$]|\w:)/.test(to) ? `${folder}/${to}` : to
    } else if (/^(popd|Pop-Location)\b/i.test(parts[0].text)) folder = ''
    const test = parts.find((p) => isTest(p.text))
    if (!test) return { key: undefined, changes: !parts.every((p) => reads(p, powershell)), fixes: false }
    // beside a test, keeping its output in a file is no change
    const others = parts.filter((p) => p !== test && (p.inner || !CAPTURES.test(p.text)))
    return {
      key: (folder && folder + '\n') + test.text.slice(0, LOOKED_AT).split('>')[0].replace(/\s+/g, ' ').replace(/\s\d$/, '').trim(),
      changes: test.inner || !others.every((p) => reads({ ...p, redirects: false }, powershell)),
      fixes: FIXES.test(test.text)
    }
  })
  const first = runs.findIndex((r) => r.key !== undefined)
  const last = runs.findLastIndex((r) => r.key !== undefined)
  const keys = runs.flatMap((r) => r.key ?? [])
  return {
    ...(keys.length ? { test: Buffer.from(keys.join(' && ')).toString() } : {}),
    early: first >= 0 && runs.some((r, i) => r.changes && r.key === undefined && i < last),
    // a test told to fix or update changes what it tests; an unfinished quote hides what follows
    // (nor is a test with something else in its own pipe that may write)
    late: open || runs.some((r, i) => r.fixes || (r.changes && (r.key !== undefined || i > last))),
    doc: pipes.some((p) => p.some((x) => x.doc && !isTest(x.text)))
  }
}

// Whole suites: a failed run of one of their files is made good when one of these passes later.
const RUN = String.raw`(?:(?:npm|pnpm|yarn|bun) (?:run )?(?:t|test)`
const QUIET = String.raw`(?: (?:--|-q|-v|--run|--ci|--silent|--coverage|--no-coverage|--reporter=\S+|--maxWorkers=\d+))*$`
const SUITES: [whole: RegExp, one: RegExp][] = [
  [new RegExp(String.raw`^${RUN}|(?:npx )?vitest(?: run)?|(?:npx )?jest)${QUIET}`), new RegExp(String.raw`^${RUN}(?![\w:-])|(?:npx )?(?:vitest|jest|mocha)\b)`)],
  [/^(?:(?:python3?|py) -m )?pytest(?: -[qv])*$/, /^(?:(?:python3?|py) -m )?(?:pytest|unittest)\b/],
  [/^cargo test(?: (?:-q|--all|--workspace))*$/, /^cargo test\b/],
  [/^go test \.\/\.\.\.(?: -v)?$/, /^go test\b/]
]
const inFolder = (key: string): [string, string] => [key.slice(0, key.lastIndexOf('\n') + 1), key.slice(key.lastIndexOf('\n') + 1)]
export function covers(whole: string, one: string): boolean {
  const [where, run] = inFolder(whole)
  const [failedIn, failed] = inFolder(one)
  // a failed run of several things is not made good by repeating one of them
  return where === failedIn && !failed.includes(' && ') && SUITES.some(([w, o]) => w.test(run) && o.test(failed))
}
