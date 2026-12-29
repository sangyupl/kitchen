// What Kitchen's own marks in the list make of shell commands and their output (review rounds 1 and 2).
import { describe, it, expect } from 'vitest'
import { buildEvidence } from '../../src/main/bulletin/evidence'
import { judge } from '../../src/main/bulletin/check'
import type { AgentEvent } from '../../src/shared/types'

let id = 0
let at = 1000
const owner: AgentEvent = { kind: 'text', role: 'user', text: 'Fix the login page', ts: 1000, origin: 'human' }
const note = { created: 1000, messages: [{ time: 1000, text: 'Fix the login page' }] }
const tool = (name: string, input: object, output = 'ok', isError = false): AgentEvent[] => {
  const u = 't' + id++
  return [
    { kind: 'tool_use', id: u, name, input, ts: (at += 10) },
    { kind: 'tool_result', toolUseId: u, text: output, isError, ts: (at += 10) }
  ]
}
const sh = (command: string, output = 'out', isError = false, name = 'Bash'): AgentEvent[] => tool(name, { command }, output, isError)
const edit = (): AgentEvent[] => tool('Write', { file_path: 'C:\\p\\login.ts', content: 'code' })
const test = (command = 'npm test', output = '3 passed', isError = false): AgentEvent[] => sh(command, output, isError)
const build = (events: AgentEvent[]) => buildEvidence([{ id: 1, messages: note.messages }], [owner, ...events], [], new Set(), 0)
/** What Kitchen makes of "finished" from a cook that cites the edits only. */
const verdict = (events: AgentEvent[]): string => {
  const ev = build(events)
  return judge({ id: 1, answer: 'finished', why: 'Because.', evidence: ev.items.filter((i) => i.kind === 'edit').map((i) => i.n) }, note, ev).answer
}

describe('a command that may change files', () => {
  const CHANGES = [
    "python - <<'EOF'\nopen(\"a.py\",\"w\").write(\"x\")\nEOF", 'python -c "import pathlib;pathlib.Path(\'a\').write_text(\'x\')"', 'node -e "require(\'fs\').writeFileSync(\'a\',\'x\')"',
    'node fix.js', 'for f in *.ts; do mv $f $f.bak; done', 'find . -name "*.ts" -delete', 'ls | xargs rm', 'git cherry-pick abc', 'git rebase main', 'git clean -fd', 'git switch other', 'git am x.patch',
    'patch -p1 < x.diff', 'npx prettier -w .', 'npm run format', 'cargo fmt', 'gofmt -w .', 'black .', 'ruff format .', 'npx eslint --fix .', 'npx jest -u', 'sed --in-place s/a/b/ x', 'sed -Ei s/a/b/ x',
    'awk -i inplace 1 x', 'curl -o src/a.ts http://x', 'npm install lodash', 'touch a.ts', 'truncate -s 0 a.ts', 'ln -sf a b', 'Rename-Item a b', 'Clear-Content a', 'ri a.ts', '[IO.File]::WriteAllText("a","x")',
    'echo x >a.ts', 'echo x 2>&1 >> a.ts', 'cat a > "src/b.ts"', 'if true; then rm a; fi', '(rm a.ts)', 'cd x && cp a b', 'git -C x checkout .', 'git checkout -- a', 'cp a b', 'dd if=a of=b',
    // readers that write
    'find . -exec rm {} \\;', 'git show HEAD:a --output=a', 'cat a | tee b', 'sort -o a a', 'sed -n 1p -i a', 'ls $(rm a)', 'echo "`rm a`"', 'Get-ChildItem | Where-Object { Remove-Item $_ }',
    'echo "a', 'npm test | grep $(rm a)', 'npm test $(rm a)', 'cat <<EOF | sh\nrm a\nEOF', 'git commit -m "$(rm a)"'
  ]

  it('is every command that is not a known reader or a plain test run', () => {
    const missed = CHANGES.filter((c) => verdict([...edit(), ...test(), ...sh(c)]) !== 'cannot tell')
    expect(missed).toEqual([])
  })

  it('counts a failed or interrupted one too, and PowerShell escapes differently', () => {
    expect(verdict([...edit(), ...test(), ...sh('node fix.js', 'boom', true)])).toBe('cannot tell')
    expect(verdict([...edit(), ...test(), ...sh('cd "C:\\dir\\"; rm a; echo "y"', '', false, 'PowerShell')])).toBe('cannot tell')
  })

  it('leaves a harmless look around alone', () => {
    const LOOKS = [
      'git status --short', 'ls -la', 'cat src/a.ts | head -20', 'cd "C:/a b" && git diff', 'git -C x log --oneline -3', 'git add -A && git commit -m "fix login > done"', 'git push',
      "git commit -m \"$(cat <<'EOF'\nfix: the login; rm nothing\n\nmore\nEOF\n)\"", "git commit -m @'\nfix: a > b\n'@", 'find . -name "*.ts" 2>/dev/null', 'grep -rn "a > b" src || true', "sed -n '1,20p' a.ts", 'wc -l a.ts; pwd; echo done',
      'Get-ChildItem src | Select-Object Name', 'Get-Content a.ts | Select-String login', 'npm test 2>&1 | tee log.txt', 'npm test > log.txt', 'CI=1 npm test'
    ]
    const stopped = LOOKS.filter((c) => verdict([...edit(), ...test(), ...sh(c, '3 passed')]) !== 'finished')
    expect(stopped).toEqual([])
    expect(verdict([...edit(), ...test(), ...tool('mcp__db__query', { q: 'delete' })])).toBe('finished') // not a shell tool
  })
})

describe('a test run', () => {
  it('failed when its output says so, whatever the exit code', () => {
    const FAILS: [string, string][] = [
      ['node --test | tail', '# pass 3\n# fail 1'], ['python -m unittest | tail', 'FAILED (failures=2)'], ['go test ./... | tail', '--- FAIL: TestX (0.0s)\nFAIL'], ['npm test | tail', '2 tests failed'],
      ['npx playwright test | tail', '1 failed\n'], ['npx tsc --noEmit | head', 'a.ts(1,2): error TS2322: Type'], ['npm run build || true', 'BUILD FAILED'], ['npm test || true', 'Failures: 2'],
      ['pytest | tail', 'no tests ran in 0.01s'], ['npx vitest run | tail', 'No test files found, exiting with code 0'], ['npx vitest run | tail', ' FAIL  src/a.test.ts > x\nAssertionError: expected 1'],
      ['npm test | tail', '✗ login rejects empty password'], ['npm test | tail', 'not ok 3 - login'], ['npm test | tail', 'npm error Missing script: "test"']
    ]
    expect(FAILS.filter(([c, o]) => verdict([...edit(), ...test(c, o)]) !== 'cannot tell')).toEqual([])
  })

  it('is known by many names', () => {
    const RUNS = [
      'npm --prefix web test', 'pnpm -r test', 'pnpm --filter web test', 'yarn workspace a test', 'npx --yes vitest run', 'bundle exec rspec', 'rspec', 'phpunit', 'deno test', 'python manage.py test', 'tox',
      'cmd /c npm test', 'powershell -Command "npm test"', 'make -j4 test', 'cargo clippy', 'nohup npm test', 'CI=1 npm test', 'cd "C:/a b" && npm test', 'bun test', 'npm run test:unit',
      'npx vitest run a.test.ts', './gradlew test', 'ruff check .', 'mypy .', 'set -o pipefail; npm test 2>&1 | tail -5'
    ]
    expect(RUNS.filter((c) => !build(test(c, 'broken', true)).tests.length)).toEqual([])
    for (const c of ['npm install -D vitest', 'python -c "open(\'tests/a\',\'w\')"', 'node -e "test()"', 'git commit -m "add test"', 'powershell -Command "npm test; rm a"'])
      expect(build(sh(c)).tests, c).toEqual([])
  })

  it('says when it shows no pass count', () => {
    expect(build(test('npx tsc --noEmit', '')).text).toContain('test result of Bash, ok, no pass count seen')
    expect(build(test('npm test', '3 passed')).text).not.toContain('no pass count')
  })

  it('that passed but is outdated blocks only without a pass after the last edit; a failed one keeps blocking', () => {
    const tsc = test('npx tsc --noEmit', '')
    expect(verdict([...edit(), ...tsc, ...edit(), ...test()])).toBe('finished')
    expect(verdict([...edit(), ...test(), ...edit()])).toBe('cannot tell')
    expect(verdict([...edit(), ...test('npx tsc --noEmit', 'error TS1: x', true), ...edit(), ...test()])).toBe('cannot tell')
    expect(verdict([...test('npx playwright test', '1 failed', true), ...edit(), ...test()])).toBe('cannot tell') // npm test does not run those
  })

  it('of one file that failed is made good by the whole suite passing later', () => {
    expect(verdict([...test('npx vitest run a.test.ts', '1 failed', true), ...edit(), ...test('npm test', '30 passed')])).toBe('finished')
    expect(verdict([...test('npm test -- a.test.ts', '1 failed', true), ...edit(), ...test('npm test', '30 passed')])).toBe('finished')
    expect(verdict([...edit(), ...test('npm test', '30 passed'), ...test('npx vitest run a.test.ts', '1 failed', true)])).toBe('cannot tell')
    expect(verdict([...test('npx vitest run a.test.ts', '1 failed', true), ...edit(), ...test('npx vitest run b.test.ts')])).toBe('cannot tell')
  })
})

describe('the rest of round 2', () => {
  const hunted = ['.ssh/config', '.aws/config', 'auth.json', '.docker/config.json', 'terraform.tfvars', 'kubeconfig', 'api-keys.json']
  const values = [
    'AIzaSyA1234567890abcdefghijklmnopqrstuv', 'xoxb-123456789012-abcdefghijkl', 'postgres://admin:hunter2pw@db/x', 'DB_PASSWORD=hunter3pw', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghij',
    'https://user:hunter5pw@github.com/x', 'sk_live_abcdefghijklmnop12345'
  ]

  it('hides more secrets', () => {
    const ev = build([...hunted.flatMap((f) => sh('cat ' + f, 'VALUE of ' + f)), ...values.flatMap((v) => sh('node x.js', v)), ...sh('export -p', 'declare -x MYKEY="hunter4pw"')])
    expect(ev.text).not.toMatch(/VALUE of|hunter|AIzaSy|xoxb-1|eyJhbG|sk_live_a/)
  })

  it('does not take a helper’s report for the agent’s answer', () => {
    const report = Array.from({ length: 3 }, () => tool('Agent', { description: 'help' }, 'report ' + 'y'.repeat(1500))).flat()
    const said = (text: string): AgentEvent => ({ kind: 'text', role: 'assistant', text, ts: (at += 10) })
    const turns = Array.from({ length: 25 }, (_, i) => [{ ...owner, text: 'note ' + i, ts: (at += 10) } as AgentEvent, ...edit(), said('z'.repeat(1950))]).flat()
    const ev = build([...report, said('I did NOT do the phone layout. ' + 'z'.repeat(1900)), ...turns])
    expect(ev.text.includes('NOT do the phone') || ev.lost.has(1)).toBe(true)
    const only = build(report)
    expect(judge({ id: 1, answer: 'answered', why: 'x', evidence: [2] }, note, only).answer).toBe('cannot tell')
  })

  it('counts great, perfect, nice, cool and good as thanks', () => {
    const events = [...edit(), ...test()]
    const ev = buildEvidence([{ id: 1, messages: [...note.messages, { time: at + 10, text: 'Great, thanks!' }] }], [owner, ...events, { ...owner, text: 'Great, thanks!', ts: at + 10 } as AgentEvent], [], new Set(), 0)
    const edits = ev.items.filter((i) => i.kind === 'edit').map((i) => i.n)
    for (const text of ['great', 'Perfect!', 'nice', 'cool', 'good', 'Great, thanks!'])
      expect(judge({ id: 1, answer: 'finished', why: 'x', evidence: edits }, { created: 1000, messages: [...note.messages, { time: at + 10, text }] }, ev).answer, text).toBe('finished')
  })

  it('reads hostile commands and output fast', () => {
    const n = 28_000
    const fill = (unit: string): string => unit.repeat(Math.ceil(n / unit.length)).slice(0, n)
    const HOSTILE = [
      ' <<a', 'x << b ', '<<a\n', '"', '\\"', "'a' ", ' ', '\n', 'a=', 'a= ', 'a=1 ', 'cross-env A=1 ', 'npm -a ', 'npm -a b ', 'node -a ', 'make -j4 ', 'npx --y ', '-', '.', 'x/', 'test', 'test ', 'test.', 'tests passed ', '1 ', '11111',
      'PASSWORD', 'PASSWORD_', 'password=', 'eyJ-', 'eyJ', 'sk-', '://a:', 'Bearer ', '-----BEGIN ', '-----BEGIN PRIVATE KEY-----', '&', '& ', '> ', '$(', '@\'\n', 'secret.', '.env', 'env ', ';env', 'find -', 'sed -n 1p ', 'git -C x ', '(', 'FAIL ', '✗',
      'cd a && ', '> a.md ', '>"a.md', '> $', 'sed -n /a', "sed -n '/a/p;", 'uniq -f 1 ', 'git branch -a ', 'password: ', '"password": ', 'PASSWORD = "', 'xpassword', '\u001b[', '\u001b[1;', 'timeout 1 '
    ]
    const slow: string[] = []
    for (const unit of HOSTILE)
      for (const [where, command, output] of [['command', fill(unit), 'x'], ['after test', 'npm test ' + fill(unit), 'x'], ['output', 'npm test', fill(unit)]] as const) {
        const time = (): number => {
          const t = performance.now()
          build(sh(command, output))
          return performance.now() - t
        }
        let ms = time()
        if (ms > 100) ms = Math.min(ms, time(), time()) // a busy laptop only ever adds time
        if (ms > 100) slow.push(`${JSON.stringify(unit)} in ${where}: ${ms.toFixed(0)} ms`)
      }
    expect(slow).toEqual([])
  }, 60_000)
})

describe('round 3', () => {
  const said = (text: string): AgentEvent => ({ kind: 'text', role: 'assistant', text, ts: (at += 10) })
  /** "finished" from a cook that cites every edit and every command that may have changed files. */
  const proven = (events: AgentEvent[]): string => {
    const ev = build(events)
    const cited = ev.items.filter((i) => i.kind === 'edit' || /^\[\d+\] command that may/.test(ev.text.split('\n').find((l) => l.startsWith(`[${i.n}] `))!))
    return judge({ id: 1, answer: 'finished', why: 'x', evidence: cited.map((i) => i.n) }, note, ev).answer
  }
  const answered = (events: AgentEvent[]): string => {
    const ev = build([...events, said('Here is the answer.')])
    return judge({ id: 1, answer: 'answered', why: 'x', evidence: [ev.items.at(-1)!.n] }, note, ev).answer
  }
  const after = (command: string, powershell = false): string => verdict([...edit(), ...test(), ...sh(command, 'ok', false, powershell ? 'PowerShell' : 'Bash')])

  it('R1: a failure is made good only by a run that repeated it, in the same folder', () => {
    const open: [string, string][] = [
      ['npm test && npx tsc --noEmit', 'npm test'], ['cd api && npm test', 'cd web && npm test'], ['cd api && npm test', 'npm test'], ['cd api; npx vitest run a.test.ts', 'cd web; npm test'],
      ['npm --prefix api test', 'npm --prefix web test'], ['make -C api test', 'make -C web test'], ['cd api && npm test', 'cd web && cd api && npm test']
    ]
    expect(open.filter(([bad, good]) => verdict([...edit(), ...test(bad, '1 failed', true), ...test(good)]) !== 'cannot tell')).toEqual([])
    const made: [string, string][] = [['cd api && npm test', 'cd "api/" && npm test'], ['cd api && npx vitest run a.test.ts', 'cd api && npm test'], ['npm test && npm run lint', 'npm test && npm run lint']]
    expect(made.filter(([bad, good]) => verdict([...test(bad, '1 failed', true), ...edit(), ...test(good)]) !== 'finished')).toEqual([])
  })

  it('a command that changed something and succeeded may be the proof, its text shown like an edit’s', () => {
    const plan = `cat > docs/plan.md <<'E'\n# Plan\n${'a step\n'.repeat(100)}E`
    for (const c of [plan, "python - <<'E'\nopen('a.md','w').write('x')\nE", 'npm install lodash']) expect(proven(sh(c, '')), c).toBe('finished')
    const ev = build(sh("python - <<'E'\n" + 'x = 1\n'.repeat(150) + 'E', ''))
    expect(ev.text).toContain('command that may have changed files, ok')
    expect(ev.text.match(/x = 1/g)!.length).toBe(150)
    expect(proven(sh(plan, 'no such folder', true))).toBe('cannot tell')
    expect(proven(tool('Bash', { command: 'node gen.js', run_in_background: true }))).toBe('cannot tell')
    expect(proven(sh('git status', ''))).toBe('cannot tell') // changes nothing: proves nothing
  })

  it('a change to text documents only does not outdate tests, but is still a change', () => {
    const NOTES = [
      'echo "done" >> progress.md', 'echo done >> $P/progress.md', 'echo done >> "C:/a b/notes.txt"', "cat >> docs/log.md <<'E'\nrm a.ts\nE", 'printf "x" > notes.txt', 'git diff > changes.txt',
      'date >> "$P/progress.md" && git status'
    ]
    expect(NOTES.filter((c) => after(c) !== 'finished')).toEqual([])
    expect(after("@'\nnote\n'@ >> $P\\progress.md", true)).toBe('finished')
    expect(after('"done" >> progress.md', true)).toBe('finished')
    const NOT_NOTES = [
      'echo x > a.ts', 'echo x >> $f', 'echo x > $F.md', 'echo x > notes.md.ts', 'echo x > requirements.txt', 'echo x > CMakeLists.txt', 'echo x > a.md; rm b', 'echo x > "$(rm a)/b.md"',
      'node gen.js > out.md', "python - <<'E' > out.md\nprint(1)\nE", 'cat <<E | sh > out.md\nrm a\nE'
    ]
    expect(NOT_NOTES.filter((c) => after(c) !== 'cannot tell')).toEqual([])
    expect(verdict([...edit(), ...test(), ...tool('Edit', { file_path: 'C:\\p\\progress.md', old_string: 'a', new_string: 'b' })])).toBe('finished')
    expect(answered([])).toBe('answered')
    expect(answered(sh('echo x >> progress.md'))).toBe('cannot tell')
    expect(answered(tool('Write', { file_path: 'C:\\p\\a.md', content: 'x' }))).toBe('cannot tell')
  })

  it('knows more commands that only read', () => {
    const LOOKS = [
      'npm test 2>&1 | cut -c1-200', 'npm test | tr -d "\\r" | uniq -c', 'uniq a.txt', 'nl a.ts | tac | column -t', 'basename a/b; dirname a/b', 'date; stat a; file a; du -sh .; df -h', 'ps aux; tasklist', 'printf "%s" x',
      'test -f a && echo y', '[ -f a ] && echo y', "sed -n '/^describe/,/^})/p' a.ts", "sed -n '/x/p;5,9p' a.ts", "sed -n '/a\\/b/p' a", 'git ls-remote origin', 'git rev-parse HEAD', 'git ls-files src',
      'git check-ignore -v a', 'git fetch origin', 'git -C x blame a.ts', 'git branch', 'git branch -a -v', 'git branch --show-current', 'git branch --list', 'gh pr view 3', 'gh pr list', 'gh pr checks', 'gh pr diff', 'gh pr create --fill',
      'gh run view 1 --log', 'gh run list', 'gh run watch 1', 'jq . a.json', 'node -v', 'npm ls', 'timeout 5 ls', 'git checkout -b fix/login', 'git switch -c fix'
    ]
    expect(LOOKS.filter((c) => after(c) !== 'finished')).toEqual([])
    const WRITES = [
      'uniq a b', 'uniq -c a b', 'sort -uo a a', 'rg --pre ./x y', 'file -C -m x', "sed -n '/x/w out' a", "sed -n '/x/{p;w out\n}' a", "sed -n '1p' -i a", 'sed "s/a/b/w c" d', 'git branch -D x', 'git branch new', 'git checkout -b x origin/main',
      'git checkout x', 'gh pr checkout 3', 'gh pr merge 3', 'gh run download 1', 'timeout 5 rm a', 'npm view x > a.json', '[IO.File]::Delete("a")', 'git pull'
    ]
    expect(WRITES.filter((c) => after(c) !== 'cannot tell')).toEqual([])
  })

  it('R3: sees a failure behind colour codes and a compiler error behind a pipe', () => {
    const FAILS: [string, string][] = [
      ['cargo build | tail', 'error[E0308]: mismatched types'], ['cargo build | tail', 'error: could not compile `x`'], ['npm test | tail', '\u001b[31m1 failed\u001b[39m'],
      ['npm test | tail', ' \u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m src/a.test.ts']
    ]
    expect(FAILS.filter(([c, o]) => verdict([...edit(), ...test(c, o)]) !== 'cannot tell')).toEqual([])
  })

  it('R4: hides more ways of writing a key', () => {
    const lines = ['{"password": "hunter1pw"}', 'password: hunter2pw', "API_KEY = 'hunter3pw'", 'const char* WIFI_PASSWORD = "hunter4pw";', '  "dbPassword" : "hunter5pw",', 'DB_PASSWORD: hunter6pw']
    const ev = build([...lines.flatMap((v) => sh('node x.js', v)), ...sh('cat key.txt', 'hunter7pw')])
    expect(ev.text).not.toContain('hunter')
    const code = 'password: string\nif (password === "") return\nconst token = await getToken()'
    expect(build(sh('node x.js', code)).text).not.toContain('not shown')
  })
})

describe('round 4', () => {
  const head = (events: AgentEvent[], n: number): string => build(events).text.split('\n').find((l) => l.startsWith(`[${n}] `))!

  it('S1: a changing command that did not work is not ok, while printing about errors is no failure', () => {
    const BROKEN: [string, string][] = [
      ['npm install foo | tail -3', 'npm error 404 Not Found'], ['npm install foo | tail', 'npm ERR! code E404'], ['python fix.py | tail', 'Traceback (most recent call last):\n  File "fix.py"'],
      ['git merge dev || true', 'CONFLICT (content): Merge conflict in a.ts'], ['git pull || true', 'fatal: not a git repository'], ['cargo add x | tail', 'error: the crate `x` could not be found'],
      ['node gen.js', 'Command running in background with ID: b1'], ['node gen.js', 'The command was moved to the background (ID: b2)'], ['npm run format | tail', 'a.ts(1,2): error TS2322: x']
    ]
    for (const [c, o] of BROKEN) expect(head(sh(c, o), 2), c).toMatch(/may have changed files, (failed|started, outcome unknown)/)
    const FINE: [string, string][] = [
      ['cat docs/errors.md', 'error: what it means\nTraceback\nfatal: x\nrunning in the background'], ['grep -rn error src', 'src/a.ts:1: npm error'],
      ["cat > docs/e.md <<'E'\nx\nE\ncat docs/e.md", 'error: how to read it'], ['python fix.py', 'fixed 3 errors, no Traceback left']
    ]
    for (const [c, o] of FINE) expect(head(sh(c, o), 2), c).not.toMatch(/failed|unknown/)
  })

  it('S2: says when other changes came after a result', () => {
    const check = sh('node check.js', 'all good')
    expect(head(check, 2)).not.toContain('came after')
    for (const later of [edit, () => sh('npm install lodash'), () => sh('echo x >> notes.md')]) expect(head([...sh('node check.js'), ...later()], 2)).toContain(', other changes came after it')
    expect(verdict([...edit(), ...sh('git status'), ...sh('npm install lodash')])).toBe('finished') // the edit still counts
    const plain = [...edit(), ...sh('cat a.ts'), ...edit()]
    const ev = build(plain)
    expect(head(plain, 3)).toContain('BEFORE the last edit')
    expect(judge({ id: 1, answer: 'finished', why: 'x', evidence: [3] }, note, ev).answer).toBe('cannot tell')
  })

  it('S3: says "code edit" when only documents changed after a result', () => {
    expect(head([...edit(), ...test(), ...sh('echo x >> notes.md')], 3)).toContain(', after the last code edit')
    expect(head([...edit(), ...test()], 3)).toMatch(/, after the last edit$/)
  })
})
