/**
 * The pure part of `npm run shard-weights`.
 * Playwright cuts the list of tests into runs of tests in file order, one run per shard, and a weight is the share of the tests that a shard takes.
 * With the number of tests per shard as the weights, a shard takes exactly that many tests.
 * The weights here make every shard take about the same time instead of the same number of tests.
 * The time of a shard is not the sum of its test seconds: its workers each take the next test as soon as they are free,
 * so one long test at the end of a shard keeps it open while the other workers stand idle.
 */

/** The workers of one shard on CI, as `workers` in playwright.config.ts has it. */
export const CI_WORKERS = 4

/** A test that takes this many seconds on average, and a test that never ran, has a time of its own in the timings. */
const OWN_TIME_SECONDS = 15

/** The seconds of the tests of a spec file: one mean for them all, or a mean and the tests that are far from it, by name. */
export type Timing = number | { mean: number; tests: Record<string, number> }
export type Timings = Record<string, Timing>

export interface ListedSpec {
  id?: string
  line?: number
  column?: number
  title: string
  tests: unknown[]
}

/** The part of `npx playwright test --list --reporter=json` that is read here. */
export interface ListedSuite {
  file?: string
  title?: string
  specs?: ListedSpec[]
  suites?: ListedSuite[]
}

export interface ListedTest {
  /** The spec file, as `e2e/name.spec.ts`. */
  file: string
  /** The titles of its groups and its own, as the list reporter prints them. */
  name: string
  /** One test of the list. The same test has the same key in every shard listing. */
  key: string
}

/** The tests in the order Playwright reads them: by file, then by line in the file, whatever the nesting of the groups. */
export function listedTests(list: { suites: ListedSuite[] }): ListedTest[] {
  const tests: ListedTest[] = []
  for (const top of list.suites) {
    const found: { spec: ListedSpec; name: string; at: number }[] = []
    // The title of the file's own suite is the file name, which is no part of a test name. A group may have no title.
    const walk = (suite: ListedSuite, groups: string[]) => {
      for (const spec of suite.specs ?? []) found.push({ spec, name: [...groups, spec.title].filter(Boolean).join(' › '), at: found.length })
      for (const child of suite.suites ?? []) walk(child, [...groups, child.title ?? ''])
    }
    walk(top, [])
    found.sort((a, b) => (a.spec.line ?? 0) - (b.spec.line ?? 0) || (a.spec.column ?? 0) - (b.spec.column ?? 0) || a.at - b.at)
    const file = `e2e/${top.file ?? ''}`
    for (const { spec, name } of found) {
      const base = spec.id ?? `${spec.line ?? 0}:${spec.column ?? 0}:${spec.title}`
      spec.tests.forEach((_, index) => tests.push({ file, name, key: `${base}#${index}` }))
    }
  }
  return tests
}

/** The seconds of every test: its own time, or the mean of its file, and the mean of all files for a file with no timing. */
export function secondsOf(tests: ListedTest[], timings: Timings): number[] {
  const means = Object.values(timings).map((timing) => (typeof timing === 'number' ? timing : timing.mean))
  const mean = means.length > 0 ? means.reduce((a, b) => a + b, 0) / means.length : 1
  return tests.map((test) => {
    const timing = timings[test.file]
    if (timing === undefined) return mean
    return typeof timing === 'number' ? timing : (timing.tests[test.name] ?? timing.mean)
  })
}

/**
 * The number of tests per shard, in order, so that the slowest shard takes as little time as a cut of the list into runs allows,
 * when each shard runs its tests on `workers` workers. The counts add up to the number of tests, and every count is at least 1.
 */
export function weightsFor(seconds: number[], shards: number, workers = 1): number[] {
  if (!Number.isInteger(shards) || shards < 1) throw new Error(`The shard count must be a whole number of at least 1, not ${shards}.`)
  if (seconds.length < shards) throw new Error(`${seconds.length} tests cannot fill ${shards} shards.`)

  /** The greedy cut into runs that stay within the limit. It is the cut with the fewest runs for that limit. */
  const cut = (limit: number): number[] => {
    const sizes: number[] = []
    const busy = Array.from({ length: workers }, () => 0)
    let size = 0
    for (const s of seconds) {
      if (Math.min(...busy) + s > limit && size > 0) {
        sizes.push(size)
        busy.fill(0)
        size = 0
      }
      take(busy, s)
      size++
    }
    sizes.push(size)
    return sizes
  }

  let low = Math.max(...seconds)
  let high = seconds.reduce((a, b) => a + b, 0)
  for (let step = 0; step < 100; step++) {
    const mid = (low + high) / 2
    if (cut(mid).length <= shards) high = mid
    else low = mid
  }
  const sizes = cut(high)

  // A cut with fewer runs than shards leaves shards empty. Split the heaviest run that holds two tests or more until every shard has one.
  while (sizes.length < shards) {
    const runs = shardSeconds(sizes, seconds, workers)
    let heaviest = -1
    for (let i = 0; i < sizes.length; i++) {
      if ((sizes[i] ?? 0) >= 2 && (heaviest < 0 || (runs[i] ?? 0) > (runs[heaviest] ?? 0))) heaviest = i
    }
    const size = sizes[heaviest] ?? 0
    sizes.splice(heaviest, 1, Math.ceil(size / 2), Math.floor(size / 2))
  }
  return sizes
}

/** Gives the next test to the worker that is free first. `busy` holds the second at which each worker is free. */
function take(busy: number[], seconds: number): void {
  const free = busy.indexOf(Math.min(...busy))
  busy[free] = (busy[free] ?? 0) + seconds
}

/**
 * The seconds that each shard takes to run its tests on `workers` workers, given the number of tests per shard and the seconds
 * of every test in listing order. With one worker it is the sum of the test seconds.
 */
export function shardSeconds(counts: number[], seconds: number[], workers = 1): number[] {
  if (counts.reduce((a, b) => a + b, 0) !== seconds.length) throw new Error(`The counts do not cover the ${seconds.length} tests.`)
  let from = 0
  return counts.map((count) => {
    const busy = Array.from({ length: workers }, () => 0)
    for (const s of seconds.slice(from, from + count)) take(busy, s)
    from += count
    return Math.max(...busy)
  })
}

/**
 * The seconds of the tests of each spec file, from the `e2e-shard` lines of one or more runs (`gh run view <id> --log`), so that
 * one slow runner counts for little. It reads the lines `✓ 12 [chrome] › e2e/name.spec.ts:10:3 › group › title (1.2s)`, where the
 * time ends in `ms`, `s` or `m`, and the lines of skipped tests, which start with `-` and take no time.
 * A test that takes long on average, or that no run ran, has its own time. The mean of a file is of its other tests.
 */
export function parseTimingsLog(log: string): Timings {
  const files = new Map<string, Map<string, { total: number; count: number }>>()
  for (const line of log.split('\n')) {
    if (!line.startsWith('e2e-shard')) continue
    const match = /\s([✓-])\s+\d+ \[chrome\] › (e2e\/[^:\s]+\.spec\.ts):\d+:\d+ › (.*?)(?: \((\d+(?:\.\d+)?)(ms|s|m)\))?\s*$/.exec(line)
    const [, mark, file = '', name = '', time, unit] = match ?? []
    if (mark === undefined || (mark === '✓' && time === undefined)) continue
    const seconds = mark === '-' ? 0 : Number(time) * (unit === 'ms' ? 0.001 : unit === 'm' ? 60 : 1)
    const tests = files.get(file) ?? new Map<string, { total: number; count: number }>()
    const entry = tests.get(name) ?? { total: 0, count: 0 }
    entry.total += seconds
    entry.count++
    files.set(file, tests.set(name, entry))
  }
  const round = (seconds: number) => Math.round(seconds * 100) / 100
  const meanOf = (values: number[]) => round(values.reduce((a, b) => a + b, 0) / values.length)
  return Object.fromEntries(
    [...files]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, tests]): [string, Timing] => {
        const all = [...tests].map(([name, { total, count }]) => ({ name, seconds: total / count }))
        const own = all.filter((test) => test.seconds === 0 || test.seconds >= OWN_TIME_SECONDS)
        const rest = all.filter((test) => !own.includes(test))
        const mean = meanOf((rest.length > 0 ? rest : all).map((test) => test.seconds))
        if (own.length === 0) return [file, mean]
        const byName = own.sort((a, b) => a.name.localeCompare(b.name)).map((test) => [test.name, round(test.seconds)])
        return [file, { mean, tests: Object.fromEntries(byName) as Record<string, number> }]
      }),
  )
}

/** The text of the `e2e-shard` job of the workflow. */
function shardJobOf(workflow: string): string {
  return /^ {2}e2e-shard:\n((?:(?: {3,}.*| *#.*)?\n)*)/m.exec(workflow)?.[1] ?? ''
}

/** The shard count of the browser tests, from `shardTotal` in the workflow. It is the one place that holds the number. */
export function shardTotalOf(workflow: string): number {
  const match = /shardTotal: \[(\d+)\]/.exec(shardJobOf(workflow))
  if (!match) throw new Error('The e2e-shard job of ci.yml has no shardTotal.')
  return Number(match[1])
}

/** The weights that the workflow sets for the shards, or undefined when it sets none. */
export function weightsLineOf(workflow: string): number[] | undefined {
  const match = /PWTEST_SHARD_WEIGHTS: '([^']*)'/.exec(shardJobOf(workflow))
  return match ? (match[1] ?? '').split(':').map(Number) : undefined
}
