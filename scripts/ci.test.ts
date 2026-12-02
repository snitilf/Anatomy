import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')

/** The text of each job in ci.yml, by name. A job starts at a line with two spaces of indentation under `jobs:`. */
function jobsOf(workflow: string): Map<string, string> {
  const jobs = new Map<string, string>()
  const body = workflow.slice(workflow.indexOf('\njobs:\n'))
  for (const match of body.matchAll(/^ {2}([a-z0-9-]+):\n((?:(?: {3,}.*| *#.*)?\n)*)/gm)) jobs.set(match[1] ?? '', match[2] ?? '')
  return jobs
}

const jobs = jobsOf(ci)
const job = (name: string) => jobs.get(name) ?? `MISSING JOB ${name}`

/**
 * The number of fixed waits left in the browser tests. A fixed wait makes every run slower and still fails on a slow machine,
 * so a new test waits for a condition instead. When you remove fixed waits, lower this number to the new count.
 */
const FIXED_WAITS = 12

describe('the CI workflow', () => {
  it('has the jobs that the required checks and the shards need', () => {
    expect([...jobs.keys()].sort()).toEqual(['check', 'e2e', 'e2e-browsers', 'e2e-shard', 'performance', 'static', 'unit'])
  })

  it('keeps check and e2e as gates that run even when a job before them failed, and pass only when it passed', () => {
    // Branch protection requires these two names. A gate that is skipped or renamed leaves every pull request blocked.
    expect(job('check')).toMatch(/needs: \[static, unit\]/)
    expect(job('e2e')).toMatch(/needs: \[e2e-shard, e2e-browsers\]\n/)
    for (const gate of ['check', 'e2e']) {
      expect(job(gate), gate).toMatch(/if: always\(\)/)
      expect(job(gate), gate).toMatch(/test "\$\w+" = success/)
    }
  })

  it('does no work in the e2e gate when every shard passed, and always runs the step that requires success', () => {
    const text = job('e2e')
    const at = text.indexOf('- name: Require every shard')
    expect(at, 'the e2e gate needs the step "Require every shard"').toBeGreaterThan(-1)
    // The step that decides the result and every step after it have no condition, so the gate cannot be skipped into a pass.
    expect(text.slice(at)).not.toMatch(/\bif:/)
    // The checkout, the install, the download, the merge and the upload only matter when a shard failed.
    const condition = "if: ${{ needs.e2e-shard.result != 'success' }}"
    expect(text.slice(0, at).split(condition).length - 1).toBe(6)
    // The only other condition before that step is the one of the job itself, `if: always()`.
    expect(text.slice(0, at).match(/\bif:/g)?.length).toBe(7)
  })

  it('splits the browser tests and the unit tests into shards', () => {
    expect(job('e2e-shard')).toMatch(/shardIndex: \[1, 2, 3, 4, 5, 6, 7, 8\]/)
    expect(job('e2e-shard')).toMatch(/shardTotal: \[8\]/)
    expect(job('e2e-shard')).toMatch(/--shard=\$\{\{ matrix\.shardIndex \}\}\/\$\{\{ matrix\.shardTotal \}\}/)
    expect(job('unit')).toMatch(/--shard=\$\{\{ matrix\.shard \}\}\/2/)
  })

  it('starts the performance job at once, and never lets it block a merge', () => {
    expect(job('performance')).not.toMatch(/needs:/)
    expect(job('performance')).toMatch(/continue-on-error: true/)
  })

  it('audits the shipped dependencies in the static job, and only fails on high findings', () => {
    expect(job('static')).toMatch(/- run: npm audit --omit=dev --audit-level=high\n/)
  })

  it('checks the formatting in the static job', () => {
    expect(job('static')).toMatch(/- run: npm run format:check\n/)
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['format:check']).toBe('oxfmt --check')
    expect(pkg.scripts['check']).toContain('npm run format:check')
  })

  it('checks for unused code in the static job', () => {
    expect(job('static')).toMatch(/- run: npm run unused\n/)
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['check']).toContain('npm run unused')
  })

  it('gives every job a time limit', () => {
    for (const [name, text] of jobs) expect(text, name).toMatch(/^ {4}timeout-minutes: \d+$/m)
  })

  it('gives no job more than 5 minutes', () => {
    for (const [name, text] of jobs) {
      const minutes = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(text)?.[1])
      expect(minutes, name).toBeLessThanOrEqual(5)
    }
  })

  it('pins every action by a full commit hash', () => {
    const uses = [...ci.matchAll(/^\s*-?\s*uses:\s*(\S.*)$/gm)].map((m) => (m[1] ?? '').trim())
    expect(uses.length).toBeGreaterThan(5)
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}\s+#/)
  })

  it('runs WebKit and Firefox in the Playwright image of the installed version, so no download can stall the job', () => {
    const text = job('e2e-browsers')
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }
    expect(text).toContain(`image: mcr.microsoft.com/playwright:v${pkg.devDependencies['@playwright/test']}-noble`)
    expect(text).not.toMatch(/playwright install/)
    expect(text).toMatch(/^ {4}timeout-minutes: 5$/m)
  })
})

describe('the CodeQL workflow', () => {
  const codeql = readFileSync(join(root, '.github/workflows/codeql.yml'), 'utf8')

  it('is its own workflow, so it is no required check and does not slow the main CI', () => {
    expect(ci).not.toMatch(/codeql/i)
    expect(codeql).toMatch(/^name: CodeQL$/m)
    expect(codeql).toMatch(/schedule:/)
    expect(codeql).toMatch(/^ {4}timeout-minutes: \d+$/m)
  })

  it('pins every action by a full commit hash', () => {
    const uses = [...codeql.matchAll(/^\s*-?\s*uses:\s*(\S.*)$/gm)].map((m) => (m[1] ?? '').trim())
    expect(uses.length).toBeGreaterThan(2)
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}\s+#/)
  })
})

describe('the browser tests', () => {
  it(`hold no more than ${FIXED_WAITS} fixed waits`, () => {
    const files = readdirSync(join(root, 'e2e'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'))
    const count = files.reduce((sum, file) => sum + (readFileSync(join(root, 'e2e', file), 'utf8').match(/\bwaitForTimeout\(/g)?.length ?? 0), 0)
    expect(count, 'wait for a condition instead: expect(...).toHaveAttribute, expect.poll, settleMap() or quiet() in e2e/helpers.ts').toBeLessThanOrEqual(
      FIXED_WAITS,
    )
    expect(count, `there are fewer fixed waits now: lower FIXED_WAITS in scripts/ci.test.ts to ${count}`).toBe(FIXED_WAITS)
  })
})

describe('the lint setup', () => {
  /** `.oxlintrc.json` allows comments, so the ones that sit on a line of their own are dropped before it is read as JSON. */
  const config = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '')) as {
    categories: Record<string, string>
    rules: Record<string, string | [string, ...unknown[]]>
  }
  const levelOf = (rule: string) => {
    const setting = config.rules[rule]
    return Array.isArray(setting) ? setting[0] : setting
  }

  it('keeps the rules that guard the data boundary and the types on, so none is dropped without a failing test', () => {
    for (const rule of [
      'no-eval',
      'no-new-func',
      'no-implied-eval',
      'react/no-danger',
      'typescript/no-explicit-any',
      'typescript/no-non-null-assertion',
      'typescript/ban-ts-comment',
      'typescript/no-floating-promises',
      'eqeqeq',
    ]) {
      expect(levelOf(rule), rule).toBe('error')
    }
  })

  it('treats the correctness and suspicious categories as errors', () => {
    expect(config.categories['correctness']).toBe('error')
    expect(config.categories['suspicious']).toBe('error')
  })

  it('lints with types and with warnings denied, and reports a disable comment that no longer disables anything', () => {
    const lint = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts['lint'] ?? ''
    expect(lint).toContain('--type-aware')
    expect(lint).toContain('--deny-warnings')
    expect(lint).toContain('--report-unused-disable-directives')
  })

  it('keeps a double cast out of src, so a value is parsed or narrowed and never forced to a type', () => {
    const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter((file) => /\.[cm]?[jt]sx?$/.test(file))
    const holders = files.filter((file) => readFileSync(join(root, 'src', file), 'utf8').includes('as unknown as'))
    expect(holders).toEqual([])
  })

  it('gives every disable comment and every @ts- comment a reason', () => {
    const skip = new Set(['src/cli/script.ts', 'bin/anatomy.test.ts', 'scripts/ci.test.ts'])
    // A directive can also end a line of code or sit in a JSX comment, so it is found anywhere on the line.
    const directive = /(?:\/\/|\/\*)\s*(?:(?:oxlint|eslint)-disable\S*|@ts-(?:ignore|expect-error|nocheck))/
    const bare: string[] = []
    for (const dir of ['src', 'e2e', 'scripts', 'bin', 'eval', '.github/scripts']) {
      const files = readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).filter(
        (file) => /\.(?:[cm]?[jt]sx?)$/.test(file) && !file.includes('node_modules') && !file.includes('fixture'),
      )
      for (const file of files) {
        const path = `${dir}/${file}`
        if (skip.has(path)) continue
        readFileSync(join(root, path), 'utf8')
          .split('\n')
          .forEach((line, index) => {
            const match = directive.exec(line)
            if (!match) return
            // Only the text after the directive counts, so a ` -- ` in the code before it is no reason.
            const rest = line.slice(match.index + match[0].length).replace(/\*\/.*$/, '')
            const reason = match[0].includes('@ts-') ? rest : rest.includes(' -- ') ? rest.slice(rest.indexOf(' -- ') + 4) : ''
            if (reason.trim().length < 10) bare.push(`${path}:${index + 1}`)
          })
      }
    }
    expect(bare, 'end the comment with " -- the reason", at least ten characters').toEqual([])
  })
})
