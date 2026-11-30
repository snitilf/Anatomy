// The pre-commit hook: the fast checks only. CI stays the gate and runs every test.
// It runs the type check, the linter, and the unit tests that sit next to a staged file (`a.ts` -> `a.test.ts`).
// It does not follow imports: a file that half the app imports would pull in nearly the whole suite, which takes a minute.
// Set SKIP_SIMPLE_GIT_HOOKS=1 to skip it for one commit.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const TEST = /\.test\.tsx?$/
const SOURCE = /\.tsx?$/

/** The unit test files for the staged paths: each staged test, and the test next to each staged source file. */
export function testsFor(staged: readonly string[], exists: (path: string) => boolean): string[] {
  const tests = new Set<string>()
  for (const path of staged) {
    if (path.startsWith('e2e/') || !SOURCE.test(path)) continue
    if (TEST.test(path)) {
      if (exists(path)) tests.add(path)
      continue
    }
    const base = path.replace(SOURCE, '')
    for (const candidate of [`${base}.test.ts`, `${base}.test.tsx`]) if (exists(candidate)) tests.add(candidate)
  }
  return [...tests].sort()
}

function run(command: string, args: readonly string[]) {
  execFileSync(command, args, { stdio: 'inherit' })
}

if (import.meta.main) {
  try {
    run('npm', ['run', '--silent', 'typecheck'])
    run('npm', ['run', '--silent', 'lint'])
    const output = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { encoding: 'utf8' })
    const tests = testsFor(output.split('\0').filter(Boolean), existsSync)
    if (tests.length > 0) run('npx', ['vitest', 'run', ...tests])
  } catch {
    process.exit(1)
  }
}
