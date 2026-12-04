import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSync, resolveConfig } from 'vite'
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

const main = readFileSync(join(root, '.github/workflows/main.yml'), 'utf8')
const release = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8')

const jobs = jobsOf(ci)
const mainJobs = jobsOf(main)
const job = (name: string) => jobs.get(name) ?? `MISSING JOB ${name}`

/**
 * The number of fixed waits left in the browser tests. A fixed wait makes every run slower and still fails on a slow machine,
 * so a new test waits for a condition instead. When you remove fixed waits, lower this number to the new count.
 */
const FIXED_WAITS = 11

/**
 * The number of shards of the browser tests. The workflow holds the number in `shardTotal`, and `npm run shard-weights` reads it from there.
 * To change it, change this number, `shardIndex`, `shardTotal` and the weights line in ci.yml, and run `npm run shard-weights -- --verify`.
 */
const SHARDS = 14

/** The version of `@playwright/test` that the weights were checked with. `PWTEST_SHARD_WEIGHTS` is an internal variable of Playwright. */
const SHARD_WEIGHTS_CHECKED_WITH = '1.65.1'

describe('the CI workflow', () => {
  it('has the jobs that the required checks and the shards need', () => {
    expect([...jobs.keys()].sort()).toEqual(['check', 'e2e', 'e2e-browsers', 'e2e-shard', 'mark', 'performance', 'static', 'unit'])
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
    const indexes = Array.from({ length: SHARDS }, (_, i) => i + 1).join(', ')
    expect(job('e2e-shard')).toContain(`shardIndex: [${indexes}]\n`)
    expect(job('e2e-shard')).toContain(`shardTotal: [${SHARDS}]\n`)
    expect(job('e2e-shard')).toMatch(/--shard=\$\{\{ matrix\.shardIndex \}\}\/\$\{\{ matrix\.shardTotal \}\}/)
    expect(job('unit')).toMatch(/--shard=\$\{\{ matrix\.shard \}\}\/2/)
  })

  it('gives every browser shard its share of the test seconds, with one positive whole weight per shard', () => {
    const line = /^ {6}PWTEST_SHARD_WEIGHTS: '([^']*)'$/m.exec(job('e2e-shard'))?.[1]
    expect(line, 'the e2e-shard job needs env PWTEST_SHARD_WEIGHTS, printed by npm run shard-weights').toBeDefined()
    const weights = (line ?? '').split(':')
    expect(weights).toHaveLength(SHARDS)
    for (const weight of weights) expect(weight).toMatch(/^[1-9]\d*$/)
  })

  it('checks the shard weights again after a Playwright upgrade, because the variable is internal to Playwright', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { devDependencies: Record<string, string>; scripts: Record<string, string> }
    expect(
      pkg.devDependencies['@playwright/test'],
      'Playwright changed. Run npm run shard-weights -- --verify, then set SHARD_WEIGHTS_CHECKED_WITH in scripts/ci.test.ts to the new version',
    ).toBe(SHARD_WEIGHTS_CHECKED_WITH)
    expect(pkg.scripts['shard-weights']).toBe('node scripts/shard-weights.ts')
  })

  it('holds the seconds of every browser spec file in e2e/shard-timings.json, and of no file that is gone', () => {
    const timings = Object.keys(JSON.parse(readFileSync(join(root, 'e2e/shard-timings.json'), 'utf8')) as Record<string, number>)
    const specs = readdirSync(join(root, 'e2e'))
      .filter((file) => file.endsWith('.spec.ts') && file !== 'performance.spec.ts')
      .map((file) => `e2e/${file}`)
    expect(
      specs.filter((spec) => !timings.includes(spec)),
      'add the new spec files: npm run shard-weights -- --timings <log of a green run>',
    ).toEqual([])
    expect(
      timings.filter((spec) => !specs.includes(spec)),
      'drop the spec files that are gone from e2e/shard-timings.json',
    ).toEqual([])
  })

  it('starts no more jobs at once than the 20 runner slots of the plan, so one run never waits for its own jobs', () => {
    const listOf = (jobName: string, key: string) =>
      (new RegExp(`^ {8}${key}: \\[([^\\]]*)\\]$`, 'm').exec(job(jobName))?.[1] ?? '').split(',').filter((item) => item.trim() !== '')
    const slots = (name: string, key?: string) => (key ? listOf(name, key).length : 1)
    // The gates (check, e2e) wait for these jobs, so they hold no slot while the others run.
    const atOnce = slots('static') + slots('unit', 'shard') + slots('e2e-shard', 'shardIndex') + slots('e2e-browsers', 'browser') + slots('performance')
    expect(atOnce, 'a run starts more jobs at once than the plan runs, so a shard waits for a slot').toBeLessThanOrEqual(20)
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

  it('runs WebKit and Firefox as one job each, and names exactly the projects of the browser config', () => {
    const text = job('e2e-browsers')
    expect(text).toMatch(/^ {8}browser: \[webkit, firefox\]$/m)
    expect(text).toMatch(/^ {6}fail-fast: false$/m)
    expect(text).toContain('run: npm run test:browsers -- --project=${{ matrix.browser }}\n')
    expect(text).toContain('name: playwright-results-browsers-${{ matrix.browser }}\n')
    const config = readFileSync(join(root, 'playwright.browsers.config.ts'), 'utf8')
    const projects = [...config.matchAll(/\{ name: '(\w+)'/g)].map((match) => match[1])
    expect(projects).toEqual(['webkit', 'firefox'])
  })

  it('runs WebKit and Firefox in the Playwright image of the installed version, so no download can stall the job', () => {
    const text = job('e2e-browsers')
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }
    expect(text).toContain(`image: mcr.microsoft.com/playwright:v${pkg.devDependencies['@playwright/test']}-noble`)
    expect(text).not.toMatch(/playwright install/)
    expect(text).toMatch(/^ {4}timeout-minutes: 5$/m)
  })
})

describe('the workflow for main', () => {
  const known = mainJobs.get('known') ?? 'MISSING JOB known'
  const caller = mainJobs.get('ci') ?? 'MISSING JOB ci'

  it('has the jobs known and ci, and nothing else', () => {
    expect([...mainJobs.keys()].sort()).toEqual(['ci', 'known'])
  })

  it('starts on a push to main, and CI itself no longer does, but still starts on a pull request and when another workflow calls it', () => {
    expect(main).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n/m)
    expect(ci).not.toMatch(/^ {2}push:/m)
    expect(ci).toMatch(/^ {2}pull_request:/m)
    expect(ci).toMatch(/^ {2}workflow_call:/m)
  })

  it('writes the mark only after check and e2e passed, with no condition of its own', () => {
    // A mark that is written when a job failed would let main skip tests that did not pass.
    expect(job('mark')).toMatch(/needs: \[check, e2e\]\n/)
    expect(job('mark')).not.toMatch(/\bif:/)
    expect(job('mark')).toMatch(/name: green-\$\{\{ env\.TREE \}\}\n/)
    expect(job('mark')).toMatch(/retention-days: 7\n/)
  })

  it('names the tree that the run tested, which is the tree of the commit that every job checked out', () => {
    // On a pull request GITHUB_SHA is the merge of the branch and main. The head of the branch holds another tree when the branch is behind.
    expect(job('mark')).toContain('git/commits/$GITHUB_SHA" --jq .tree.sha')
    expect(job('mark')).not.toMatch(/pull_request/)
    expect(ci).not.toMatch(/^\s*ref:/m)
  })

  it('does not fail the run when the mark cannot be written, because a release waits for this workflow', () => {
    expect(job('mark')).toMatch(/^ {4}continue-on-error: true$/m)
  })

  it('lets no other job fail without failing the run', () => {
    const lenient = [...jobs.keys()].filter((name) => /^ {4}continue-on-error:/m.test(job(name)))
    expect(lenient).toEqual(['mark'])
  })

  it('looks for the mark with the script, which fails closed, and runs CI when the lookup did not say green', () => {
    expect(known).toMatch(/- uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n/)
    expect(known.indexOf('actions/checkout')).toBeLessThan(known.indexOf('known-tree.sh'))
    expect(known).toMatch(/id: lookup\n {8}continue-on-error: true\n {8}timeout-minutes: 1\n/)
    expect(known).toMatch(/run: bash \.github\/scripts\/known-tree\.sh\n/)
    expect(known).toMatch(/REPOSITORY_ID: \$\{\{ github\.repository_id \}\}/)
    expect(known).toMatch(/green: \$\{\{ steps\.lookup\.outputs\.green \}\}/)
    expect(caller).toMatch(/needs: known\n/)
    expect(caller).toContain("if: ${{ !cancelled() && needs.known.outputs.green != 'true' }}")
    expect(caller).toMatch(/uses: \.\/\.github\/workflows\/ci\.yml\n/)
  })

  it('gives the lookup a short time limit and read access only', () => {
    const minutes = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(known)?.[1])
    expect(minutes).toBeGreaterThan(0)
    expect(minutes).toBeLessThanOrEqual(5)
    expect(main).toMatch(/^permissions:\n {2}contents: read\n/m)
    expect(known).not.toMatch(/: write/)
  })

  it('pins every action by a full commit hash', () => {
    const uses = [...main.matchAll(/^\s*-?\s*uses:\s*(\S.*)$/gm)].map((m) => (m[1] ?? '').trim()).filter((line) => !line.startsWith('./'))
    expect(uses.length).toBeGreaterThan(0)
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}\s+#/)
  })

  it('has no concurrency group, because the group of ci.yml is the same one and would cancel the run', () => {
    expect(main).not.toMatch(/^\s*concurrency:/m)
  })

  it('leaves the release workflow calling CI directly, so a tag always runs every job', () => {
    expect(release).toMatch(/^ {2}ci:\n {4}needs: tag\n {4}uses: \.\/\.github\/workflows\/ci\.yml\n/m)
    expect(release).not.toMatch(/known|main\.yml/)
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

describe('the platforms workflow', () => {
  const path = join(root, '.github/workflows/platforms.yml')
  const platforms = existsSync(path) ? readFileSync(path, 'utf8') : 'MISSING FILE platforms.yml'

  it('starts on a push to main and by hand, and never on a pull request, so it does not take runners from one', () => {
    expect(platforms).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:\n\n/m)
    expect(platforms).not.toMatch(/pull_request|workflow_call|schedule/)
  })

  it('runs the smoke of the tarball in one job on macOS and one on Windows, each with a limit of 5 minutes', () => {
    expect([...jobsOf(platforms).keys()]).toEqual(['smoke'])
    const text = jobsOf(platforms).get('smoke') ?? ''
    expect(text).toMatch(/^ {8}os: \[macos-latest, windows-latest\]$/m)
    expect(text).toMatch(/^ {6}fail-fast: false$/m)
    expect(text).toMatch(/^ {4}timeout-minutes: 5$/m)
    expect(text).toContain('node scripts/package-release.ts')
    expect(text).toContain('node scripts/release/smoke.mjs')
  })

  it('may only read, and pins every action by a full commit hash that ci.yml pins too', () => {
    expect(platforms).toMatch(/^permissions:\n {2}contents: read\n\n/m)
    const usesOf = (workflow: string) => [...workflow.matchAll(/^\s*-?\s*uses:\s*(\S.*)$/gm)].map((m) => (m[1] ?? '').trim())
    expect(usesOf(platforms).length).toBeGreaterThan(1)
    for (const line of usesOf(platforms)) {
      expect(line).toMatch(/@[0-9a-f]{40}\s+#/)
      expect(usesOf(ci)).toContain(line)
    }
  })
})

describe('the pull request text workflow', () => {
  const path = join(root, '.github/workflows/pr-text.yml')
  const prText = existsSync(path) ? readFileSync(path, 'utf8') : 'MISSING FILE pr-text.yml'
  const text = jobsOf(prText).get('pr-text') ?? 'MISSING JOB pr-text'

  it('starts on a pull request and again when its title or body is edited, and is not part of CI', () => {
    expect(prText).toMatch(/^on:\n {2}pull_request:\n {4}types: \[opened, edited, reopened, synchronize\]\n\n/m)
    expect(prText).not.toMatch(/workflow_call|push:|schedule/)
    expect(ci).not.toMatch(/pr-text/)
  })

  it('runs one job of at most 2 minutes, with read access only', () => {
    expect([...jobsOf(prText).keys()]).toEqual(['pr-text'])
    expect(Number(/^ {4}timeout-minutes: (\d+)$/m.exec(text)?.[1])).toBeLessThanOrEqual(2)
    expect(prText).toMatch(/^permissions:\n {2}contents: read\n\n/m)
  })

  it('runs scripts/pr-text.ts, and passes the text of the pull request through the environment only', () => {
    expect(text).toContain('- run: node scripts/pr-text.ts\n')
    expect(existsSync(join(root, 'scripts/pr-text.ts'))).toBe(true)
    for (const name of ['PR_TITLE', 'PR_BODY', 'PR_AUTHOR']) expect(text).toMatch(new RegExp(`^ {10}${name}: \\$\\{\\{ github\\.event\\.pull_request\\.`, 'm'))
    // An expression in a run line would put the title into the shell command.
    for (const run of text.matchAll(/^\s*-?\s*run: (.*)$/gm)) expect(run[1]).not.toContain('${{')
  })

  it('pins every action by a full commit hash that ci.yml pins too', () => {
    const usesOf = (workflow: string) => [...workflow.matchAll(/^\s*-?\s*uses:\s*(\S.*)$/gm)].map((m) => (m[1] ?? '').trim())
    expect(usesOf(prText).length).toBeGreaterThan(1)
    for (const line of usesOf(prText)) {
      expect(line).toMatch(/@[0-9a-f]{40}\s+#/)
      expect(usesOf(ci)).toContain(line)
    }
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

interface Node {
  type: string
  start: number
  name?: string
  [key: string]: unknown
}

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'

/** Calls `visit` on every node of a syntax tree. */
function walk(node: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (!isNode(node)) return
  visit(node)
  for (const [key, child] of Object.entries(node)) if (key !== 'parent' && typeof child === 'object') walk(child, visit)
}

describe('the TypeScript setup', () => {
  it('keeps every strict flag on in the app and the Node configs, so none is weakened without a failing test', () => {
    for (const file of ['tsconfig.app.json', 'tsconfig.node.json']) {
      const text = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      const options = (JSON.parse(text) as { compilerOptions: Record<string, unknown> }).compilerOptions
      for (const flag of [
        'strict',
        'noUncheckedIndexedAccess',
        'exactOptionalPropertyTypes',
        'erasableSyntaxOnly',
        'verbatimModuleSyntax',
        'noUnusedLocals',
        'noUnusedParameters',
        'noFallthroughCasesInSwitch',
      ]) {
        expect(options[flag], `${file} ${flag}`).toBe(true)
      }
    }
  })
})

describe('the dev and preview servers', () => {
  it('listen on the loopback address only', async () => {
    const config = await resolveConfig({ configFile: 'vite.config.ts', logLevel: 'silent' }, 'serve', 'development')
    expect(config.server.host).toBe('127.0.0.1')
    expect(config.preview.host).toBe('127.0.0.1')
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
      'no-restricted-properties',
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

  it('parses JSON as unknown in the app and the tool, and never casts the result of JSON.parse to a type', () => {
    // `JSON.parse(text) as Foo` and `const x: Foo = JSON.parse(text)` trust the text. Parse it as unknown and check its shape.
    const files = ['src', 'bin']
      .flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map((file) => `${dir}/${file.replaceAll('\\', '/')}`))
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith('src/test/'))
    const unwrap = (node: Node): Node => (node.type === 'ParenthesizedExpression' ? unwrap(node['expression'] as Node) : node)
    const isParse = (node: unknown): boolean => {
      if (!isNode(node)) return false
      const call = unwrap(node)
      const callee = call['callee'] as Node | undefined
      return (
        call.type === 'CallExpression' &&
        callee?.type === 'MemberExpression' &&
        (callee['object'] as Node).name === 'JSON' &&
        (callee['property'] as Node).name === 'parse'
      )
    }
    const typed = (annotation: unknown) => isNode(annotation) && annotation.type !== 'TSUnknownKeyword'
    const casts: string[] = []
    for (const file of files) {
      const text = readFileSync(join(root, file), 'utf8')
      const { program } = parseSync(file, text, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' })
      walk(program, (node) => {
        const cast = (node.type === 'TSAsExpression' || node.type === 'TSTypeAssertion') && isParse(node['expression']) && typed(node['typeAnnotation'])
        const id = node['id'] as Node | undefined
        const declared = node.type === 'VariableDeclarator' && isParse(node['init']) && typed((id?.['typeAnnotation'] as Node | undefined)?.['typeAnnotation'])
        if (cast || declared) casts.push(`${file}:${text.slice(0, node.start).split('\n').length}`)
      })
    }
    expect(casts, 'parse as unknown and check the shape, with a Zod schema or a type guard').toEqual([])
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
