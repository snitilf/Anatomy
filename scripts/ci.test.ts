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
    expect([...jobs.keys()].sort()).toEqual(['check', 'e2e', 'e2e-shard', 'performance', 'static', 'unit'])
  })

  it('keeps check and e2e as gates that run even when a job before them failed, and pass only when it passed', () => {
    // Branch protection requires these two names. A gate that is skipped or renamed leaves every pull request blocked.
    expect(job('check')).toMatch(/needs: \[static, unit\]/)
    expect(job('e2e')).toMatch(/needs: e2e-shard\n/)
    for (const gate of ['check', 'e2e']) {
      expect(job(gate), gate).toMatch(/if: always\(\)/)
      expect(job(gate), gate).toMatch(/test "\$\w+" = success/)
    }
  })

  it('splits the browser tests and the unit tests into shards', () => {
    expect(job('e2e-shard')).toMatch(/shardIndex: \[1, 2, 3, 4, 5, 6\]/)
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

  it('gives every job a time limit', () => {
    for (const [name, text] of jobs) expect(text, name).toMatch(/^ {4}timeout-minutes: \d+$/m)
  })

  it('pins every action by a full commit hash', () => {
    const uses = [...ci.matchAll(/^\s*-?\s*uses:\s*(\S.*)$/gm)].map((m) => (m[1] ?? '').trim())
    expect(uses.length).toBeGreaterThan(5)
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}\s+#/)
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
    expect(count, 'wait for a condition instead: expect(...).toHaveAttribute, expect.poll, settleMap() or quiet() in e2e/helpers.ts').toBeLessThanOrEqual(FIXED_WAITS)
    expect(count, `there are fewer fixed waits now: lower FIXED_WAITS in scripts/ci.test.ts to ${count}`).toBe(FIXED_WAITS)
  })
})
