import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CI_WORKERS,
  listedTests,
  parseTimingsLog,
  secondsOf,
  shardSeconds,
  shardTotalOf,
  weightsFor,
  weightsLineOf,
  type ListedSuite,
  type ListedTest,
  type Timings,
} from './lib/shardWeights.ts'

// Splits the browser tests over the shards by seconds, so every shard of CI takes about the same time on its workers.
// The shard count is `shardTotal` in .github/workflows/ci.yml. The seconds are those in e2e/shard-timings.json.
//
//   npm run shard-weights                      prints the line for PWTEST_SHARD_WEIGHTS in ci.yml
//   npm run shard-weights -- --verify          lists every shard with the weights that ci.yml sets, and fails unless each test is in exactly one
//   npm run shard-weights -- --timings <log>   writes e2e/shard-timings.json again from the log of a run (gh run view <id> --log).
//                                              Name it once for each of several runs, because runners differ.
const { values } = parseArgs({ options: { verify: { type: 'boolean', default: false }, timings: { type: 'string', multiple: true } } })

const root = join(import.meta.dirname, '..')
const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
const timingsPath = join(root, 'e2e/shard-timings.json')
/** The same filter as the `e2e-shard` job of CI. */
const FILTER = 'e2e/(?!performance\\.spec\\.ts).*\\.spec\\.ts'

function list(extraArgs: string[] = [], env: Record<string, string> = {}): { suites: ListedSuite[] } {
  const result = spawnSync('npx', ['playwright', 'test', FILTER, '--list', '--reporter=json', ...extraArgs], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, ...env },
  })
  let parsed: { suites: ListedSuite[]; errors?: { message?: string }[] } | undefined
  try {
    parsed = JSON.parse(result.stdout) as { suites: ListedSuite[]; errors?: { message?: string }[] }
  } catch {
    // The output is no JSON, so the message is on stderr.
  }
  if (result.status !== 0 || !parsed || (parsed.errors?.length ?? 0) > 0) {
    console.error(parsed?.errors?.map((error) => error.message).join('\n') || result.stderr || result.stdout)
    process.exit(1)
  }
  return parsed
}

if (values.timings) {
  const timings = parseTimingsLog(values.timings.map((path) => readFileSync(path, 'utf8')).join('\n'))
  if (Object.keys(timings).length === 0) {
    console.error(`No passed browser test lines in ${values.timings.join(', ')}.`)
    process.exit(1)
  }
  writeFileSync(timingsPath, `${JSON.stringify(timings, null, 1)}\n`)
  console.log(`Wrote ${Object.keys(timings).length} spec files to e2e/shard-timings.json. Now run: npm run shard-weights`)
  process.exit(0)
}

const shards = shardTotalOf(workflow)
// Playwright runs the tests that need a worker of their own, for an option such as `launchOptions` or `trace`, after all others.
const specs = readdirSync(join(root, 'e2e')).filter((name) => name.endsWith('.spec.ts'))
const lastFiles = new Set(
  specs.filter((name) => /test\.use\(.*(launchOptions|trace):/.test(readFileSync(join(root, 'e2e', name), 'utf8'))).map((name) => `e2e/${name}`),
)
const inRunOrder = (listed: ListedTest[]) => [...listed.filter((test) => !lastFiles.has(test.file)), ...listed.filter((test) => lastFiles.has(test.file))]
const tests = inRunOrder(listedTests(list()))
const timings = JSON.parse(readFileSync(timingsPath, 'utf8')) as Timings
const seconds = secondsOf(tests, timings)
const counts = weightsFor(seconds, shards, CI_WORKERS)
const line = counts.join(':')
const largest = Math.max(...shardSeconds(counts, seconds, CI_WORKERS))
const total = seconds.reduce((a, b) => a + b, 0)
console.error(
  `${tests.length} tests, ${total.toFixed(0)} test seconds, ${shards} shards of ${CI_WORKERS} workers: slowest ${largest.toFixed(0)} s, even share ${(total / shards / CI_WORKERS).toFixed(0)} s`,
)

if (!values.verify) {
  console.log(line)
  process.exit(0)
}

// Verify with the line that ci.yml sets, because that is the one CI runs.
const set = weightsLineOf(workflow)
if (!set) {
  console.error('ci.yml sets no PWTEST_SHARD_WEIGHTS for the e2e-shard job.')
  process.exit(1)
}
const weights = set.join(':')
const seen = new Map<string, number>()
for (const test of tests) seen.set(test.key, 0)
const problems: string[] = []
for (let shard = 1; shard <= shards; shard++) {
  const listed = listedTests(list([`--shard=${shard}/${shards}`], { PWTEST_SHARD_WEIGHTS: weights }))
  const part = secondsOf(inRunOrder(listed), timings)
  const [time = 0] = shardSeconds([part.length], part, CI_WORKERS)
  console.error(`shard ${shard}/${shards}: ${listed.length} tests, ${time.toFixed(0)} s on ${CI_WORKERS} workers`)
  for (const test of listed) {
    if (!seen.has(test.key)) problems.push(`shard ${shard} lists a test that the full list does not have: ${test.key}`)
    else seen.set(test.key, (seen.get(test.key) ?? 0) + 1)
  }
}
for (const [key, count] of seen) if (count !== 1) problems.push(`${key} is in ${count} shards`)
if (problems.length > 0) {
  console.error(`The weights '${weights}' do not split the tests into exactly one shard each:\n${problems.slice(0, 20).join('\n')}`)
  process.exit(1)
}
console.error(`Every one of the ${tests.length} tests is in exactly one of the ${shards} shards.`)
if (weights !== line) console.error(`The line in ci.yml differs from the one computed now. Use: ${line}`)
console.log(weights)
