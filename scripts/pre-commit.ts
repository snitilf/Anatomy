// The pre-commit hook: the fast checks only. CI stays the gate and runs every test.
// It first refuses a commit on main: work goes on a feature branch and reaches main through a pull request.
// It runs the type check, the format check on the staged files, the linter, and the unit tests that sit next to a staged file (`a.ts` -> `a.test.ts`).
// It does not follow imports: a file that half the app imports would pull in nearly the whole suite, which takes a minute.
// Set SKIP_SIMPLE_GIT_HOOKS=1 to skip it for one commit.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const TEST = /\.test\.tsx?$/
const SOURCE = /\.tsx?$/
// What oxfmt can format. `.oxfmtrc.json` ignores the generated and data files among them.
const FORMATTED = /\.(tsx?|css|mjs|cjs|js)$/

/** The staged paths that the formatter checks. */
export function formatTargets(staged: readonly string[]): string[] {
  return staged.filter((path) => FORMATTED.test(path))
}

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

/** Why the hook refuses a commit on this branch, or undefined. A detached HEAD, as in a rebase, has the branch ''. */
export function branchProblem(branch: string): string | undefined {
  if (branch !== 'main') return undefined
  return 'pre-commit: this commit is on main. Make a feature branch with git switch -c <type>/<name>, and open a pull request. SKIP_SIMPLE_GIT_HOOKS=1 skips this hook for one commit.'
}

function currentBranch(): string {
  try {
    return execFileSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

function run(command: string, args: readonly string[]) {
  execFileSync(command, args, { stdio: 'inherit' })
}

if (import.meta.main) {
  const problem = branchProblem(currentBranch())
  if (problem !== undefined) {
    console.error(problem)
    process.exit(1)
  }
  try {
    const output = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { encoding: 'utf8' })
    const staged = output.split('\0').filter(Boolean)
    run('npm', ['run', '--silent', 'typecheck'])
    const toFormat = formatTargets(staged)
    if (toFormat.length > 0) run('npx', ['oxfmt', '--check', '--no-error-on-unmatched-pattern', ...toFormat])
    run('npm', ['run', '--silent', 'lint'])
    const tests = testsFor(staged, existsSync)
    if (tests.length > 0) run('npx', ['vitest', 'run', ...tests])
  } catch {
    process.exit(1)
  }
}
