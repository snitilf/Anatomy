/**
 * The pure part of `npm run shard-weights`.
 * Playwright cuts the list of tests into runs of tests in file order, one run per shard, and a weight is the share of the tests that a shard takes.
 * With the number of tests per shard as the weights, a shard takes exactly that many tests.
 * The weights here make every shard hold the same test seconds instead of the same number of tests.
 */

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
  specs?: ListedSpec[]
  suites?: ListedSuite[]
}

export interface ListedTest {
  /** The spec file, as `e2e/name.spec.ts`. */
  file: string
  /** One test of the list. The same test has the same key in every shard listing. */
  key: string
}

/** The tests in the order Playwright reads them: by file, then by line in the file, whatever the nesting of the groups. */
export function listedTests(list: { suites: ListedSuite[] }): ListedTest[] {
  const tests: ListedTest[] = []
  for (const top of list.suites) {
    const found: { spec: ListedSpec; at: number }[] = []
    const walk = (suite: ListedSuite) => {
      for (const spec of suite.specs ?? []) found.push({ spec, at: found.length })
      for (const child of suite.suites ?? []) walk(child)
    }
    walk(top)
    found.sort((a, b) => (a.spec.line ?? 0) - (b.spec.line ?? 0) || (a.spec.column ?? 0) - (b.spec.column ?? 0) || a.at - b.at)
    const file = `e2e/${top.file ?? ''}`
    for (const { spec } of found) {
      const base = spec.id ?? `${spec.line ?? 0}:${spec.column ?? 0}:${spec.title}`
      spec.tests.forEach((_, index) => tests.push({ file, key: `${base}#${index}` }))
    }
  }
  return tests
}

/** The seconds of every test: the mean of its file, and the mean of all files for a file with no timing. */
export function secondsOf(tests: ListedTest[], timings: Record<string, number>): number[] {
  const values = Object.values(timings)
  const mean = values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 1
  return tests.map((test) => timings[test.file] ?? mean)
}

/**
 * The number of tests per shard, in order, so that the largest shard holds as few test seconds as a cut of the list into runs allows.
 * The counts add up to the number of tests, and every count is at least 1.
 */
export function weightsFor(seconds: number[], shards: number): number[] {
  if (!Number.isInteger(shards) || shards < 1) throw new Error(`The shard count must be a whole number of at least 1, not ${shards}.`)
  if (seconds.length < shards) throw new Error(`${seconds.length} tests cannot fill ${shards} shards.`)

  /** The greedy cut into runs that stay within the limit. It is the cut with the fewest runs for that limit. */
  const cut = (limit: number): number[] => {
    const sizes: number[] = []
    let used = 0
    let size = 0
    for (const s of seconds) {
      if (used + s > limit && size > 0) {
        sizes.push(size)
        used = 0
        size = 0
      }
      used += s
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
    const runs = shardSeconds(sizes, seconds)
    let heaviest = -1
    for (let i = 0; i < sizes.length; i++) {
      if ((sizes[i] ?? 0) >= 2 && (heaviest < 0 || (runs[i] ?? 0) > (runs[heaviest] ?? 0))) heaviest = i
    }
    const size = sizes[heaviest] ?? 0
    sizes.splice(heaviest, 1, Math.ceil(size / 2), Math.floor(size / 2))
  }
  return sizes
}

/** The test seconds of each shard, given the number of tests per shard and the seconds of every test in listing order. */
export function shardSeconds(counts: number[], seconds: number[]): number[] {
  if (counts.reduce((a, b) => a + b, 0) !== seconds.length) throw new Error(`The counts do not cover the ${seconds.length} tests.`)
  let from = 0
  return counts.map((count) => {
    const part = seconds.slice(from, from + count).reduce((a, b) => a + b, 0)
    from += count
    return part
  })
}

/**
 * The mean seconds of one passed test for each spec file, from the log of a green run (`gh run view <id> --log`).
 * It reads the lines `✓ 12 [chrome] › e2e/name.spec.ts:10:3 › title (1.2s)` of the `e2e-shard` jobs. The time ends in `ms`, `s` or `m`.
 */
export function parseTimingsLog(log: string): Record<string, number> {
  const sums = new Map<string, { total: number; count: number }>()
  for (const line of log.split('\n')) {
    if (!line.startsWith('e2e-shard')) continue
    const match = /✓\s+\d+ \[chrome\] › (e2e\/[^:\s]+\.spec\.ts):\d+:\d+ › .*\((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/.exec(line)
    if (!match) continue
    const scale = match[3] === 'ms' ? 0.001 : match[3] === 'm' ? 60 : 1
    const entry = sums.get(match[1] ?? '') ?? { total: 0, count: 0 }
    entry.total += Number(match[2]) * scale
    entry.count++
    sums.set(match[1] ?? '', entry)
  }
  return Object.fromEntries([...sums].sort(([a], [b]) => a.localeCompare(b)).map(([file, { total, count }]) => [file, Math.round((total / count) * 100) / 100]))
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
