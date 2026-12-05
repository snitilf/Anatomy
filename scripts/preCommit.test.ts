import { describe, expect, it } from 'vitest'
import { branchProblem, formatTargets, testsFor } from './pre-commit.ts'

describe('the pre-commit hook', () => {
  const files = new Set(['src/a.test.ts', 'src/b.test.tsx', 'src/my dir/c.test.ts', 'src/d.test.ts'])
  const exists = (path: string) => files.has(path)

  it('runs the test next to each staged source file, and each staged test', () => {
    expect(testsFor(['src/a.ts', 'src/b.tsx', 'src/my dir/c.ts', 'src/d.test.ts'], exists)).toEqual([
      'src/a.test.ts',
      'src/b.test.tsx',
      'src/d.test.ts',
      'src/my dir/c.test.ts',
    ])
  })

  it('runs nothing for files with no test, browser tests, other files, or a deleted test', () => {
    expect(testsFor(['src/none.ts', 'e2e/app.ts', 'README.md', 'src/gone.test.ts'], exists)).toEqual([])
  })

  it('runs a test once when both it and its source are staged', () => {
    expect(testsFor(['src/a.ts', 'src/a.test.ts'], exists)).toEqual(['src/a.test.ts'])
  })

  it('checks the formatting of staged code and style files only', () => {
    expect(formatTargets(['src/a.ts', 'src/b.tsx', 'src/c.module.css', 'README.md', 'schema/board.schema.json', 'scripts/x.mjs'])).toEqual([
      'src/a.ts',
      'src/b.tsx',
      'src/c.module.css',
      'scripts/x.mjs',
    ])
  })

  it('refuses a commit on main, names the way out, and lets every other branch and a detached HEAD through', () => {
    expect(branchProblem('main')).toMatch(/^pre-commit: this commit is on main\..*SKIP_SIMPLE_GIT_HOOKS=1/)
    for (const branch of ['chore/commit-and-doc-checks', 'main-fix', 'fix/main', '']) expect(branchProblem(branch), branch).toBeUndefined()
  })
})
