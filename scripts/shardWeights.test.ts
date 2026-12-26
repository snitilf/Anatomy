import { describe, expect, it, vi } from 'vitest'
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
} from './lib/shardWeights.ts'

const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0)

describe('weightsFor', () => {
  it('gives every test to one shard, and every shard at least one test', () => {
    for (const [seconds, shards] of [
      [Array.from({ length: 100 }, (_, i) => 1 + (i % 7)), 8],
      [Array.from({ length: 956 }, (_, i) => 1 + ((i * 37) % 19)), 15],
      [[5, 1, 1], 3],
      [[1, 1, 1, 1], 4],
      [[3], 1],
    ] as const) {
      const counts = weightsFor([...seconds], shards)
      expect(counts).toHaveLength(shards)
      expect(sum(counts)).toBe(seconds.length)
      for (const count of counts) expect(count).toBeGreaterThanOrEqual(1)
    }
  })

  it('keeps the largest shard within 10% of the even share when one file is slow', () => {
    // 20 files of 40 tests, one file ten times slower than the others, in file order.
    const seconds = Array.from({ length: 800 }, (_, i) => (Math.floor(i / 40) === 9 ? 20 : 2))
    for (const shards of [8, 12, 15]) {
      const per = shardSeconds(weightsFor(seconds, shards), seconds)
      expect(Math.max(...per)).toBeLessThanOrEqual((sum(seconds) / shards) * 1.1)
    }
  })

  it('beats the equal count split on a list with a slow stretch', () => {
    const seconds = Array.from({ length: 160 }, (_, i) => (i < 40 ? 8 : 1))
    const equal = Array.from({ length: 8 }, () => 20)
    expect(Math.max(...shardSeconds(weightsFor(seconds, 8), seconds))).toBeLessThan(Math.max(...shardSeconds(equal, seconds)))
  })

  it('fails when there are fewer tests than shards, or a shard count that is no whole number', () => {
    expect(() => weightsFor([1, 2], 3)).toThrow(/cannot fill 3 shards/)
    expect(() => weightsFor([1, 2, 3], 0)).toThrow(/shard count/)
    expect(() => weightsFor([1, 2, 3], 1.5)).toThrow(/shard count/)
  })
})

describe('shardSeconds', () => {
  it('adds the seconds of the tests in each run', () => {
    expect(shardSeconds([2, 1, 3], [1, 2, 3, 4, 5, 6])).toEqual([3, 3, 15])
  })

  it('fails when the counts do not cover the tests', () => {
    expect(() => shardSeconds([2, 1], [1, 2, 3, 4])).toThrow(/cover/)
  })
})

describe('the workers of a shard', () => {
  it('takes the time until the last worker is done, when each takes the next test as soon as it is free', () => {
    expect(shardSeconds([5], [3, 1, 1, 1, 4], 2)).toEqual([7])
    expect(shardSeconds([2, 3], [3, 1, 1, 1, 4], 2)).toEqual([3, 5])
  })

  it('cuts by that time, not by the sum, so long tests are spread until the workers are full', () => {
    // Four long tests fill four workers for 100s. A cut by sums alone puts them beside short ones and leaves workers idle.
    const seconds = [...Array.from({ length: 40 }, () => 10), ...Array.from({ length: 8 }, () => 100)]
    const times = shardSeconds(weightsFor(seconds, 3, 4), seconds, 4)
    expect(Math.max(...times)).toBe(100)
  })

  it('counts on as many workers as CI has', async () => {
    vi.stubEnv('CI', 'true')
    const config = (await import('../playwright.config.ts')) as { default: { workers: number } }
    vi.unstubAllEnvs()
    expect(config.default.workers).toBe(CI_WORKERS)
  })
})

describe('listedTests and secondsOf', () => {
  const suites: ListedSuite[] = [
    {
      file: 'a.spec.ts',
      specs: [{ id: 'a1', line: 3, column: 5, title: 'one', tests: [{}] }],
      suites: [{ file: 'a.spec.ts', specs: [{ id: 'a2', line: 9, column: 7, title: 'two', tests: [{}] }] }],
    },
    { file: 'b.spec.ts', specs: [{ id: 'b1', line: 1, column: 1, title: 'three', tests: [{}, {}] }] },
  ]

  it('lists the tests in the order Playwright reads them: by file, then by line in the file, whatever the nesting', () => {
    expect(listedTests({ suites }).map((test) => `${test.file}:${test.key}`)).toEqual([
      'e2e/a.spec.ts:a1#0',
      'e2e/a.spec.ts:a2#0',
      'e2e/b.spec.ts:b1#0',
      'e2e/b.spec.ts:b1#1',
    ])
  })

  it('counts a file with no timing as the mean of all files', () => {
    const tests = listedTests({ suites })
    expect(secondsOf(tests, { 'e2e/a.spec.ts': 1, 'e2e/c.spec.ts': 5 })).toEqual([1, 1, 3, 3])
  })

  it('names a test as the list reporter does, and takes its own time where the file has one', () => {
    const named: ListedSuite[] = [
      {
        file: 'a.spec.ts',
        title: 'a.spec.ts',
        suites: [
          {
            title: 'on a board',
            suites: [
              {
                title: '',
                specs: [
                  { line: 1, title: 'slow', tests: [{}] },
                  { line: 2, title: 'other', tests: [{}] },
                ],
              },
            ],
          },
        ],
      },
    ]
    const tests = listedTests({ suites: named })
    expect(tests.map((test) => test.name)).toEqual(['on a board › slow', 'on a board › other'])
    expect(secondsOf(tests, { 'e2e/a.spec.ts': { mean: 2, tests: { 'on a board › slow': 60 } } })).toEqual([60, 2])
  })
})

describe('parseTimingsLog', () => {
  const line = (job: string, text: string) => `${job}\tBrowser tests\t2026-12-02T14:00:00.0000000Z ${text}`

  it('takes the mean of the passed tests of each file in the shard jobs, in ms, s and m', () => {
    const log = [
      line('e2e-shard (1, 8)', '  ✓   1 [chrome] › e2e/a.spec.ts:10:3 › first (1.5s)'),
      line('e2e-shard (1, 8)', '  ✓   2 [chrome] › e2e/a.spec.ts:20:3 › second (500ms)'),
      line('e2e-shard (2, 8)', '  ✘   5 [chrome] › e2e/a.spec.ts:20:3 › failed (30.0s)'),
      line('e2e-browsers', '  ✓   6 [webkit] › e2e/journey.spec.ts:5:1 › other (9.0s)'),
      line('static', 'unrelated (4s)'),
    ].join('\n')
    expect(parseTimingsLog(log)).toEqual({ 'e2e/a.spec.ts': 1 })
  })

  it('gives a long test and a skipped test their own time, as the mean of every run in the log', () => {
    const log = [
      line('e2e-shard (1, 8)', '  ✓   1 [chrome] › e2e/b.spec.ts:5:1 › on a board › long (1.2m)'),
      line('e2e-shard (1, 8)', '  ✓   2 [chrome] › e2e/b.spec.ts:9:1 › short (2.0s)'),
      line('e2e-shard (1, 8)', '  -   3 [chrome] › e2e/b.spec.ts:12:1 › skipped'),
      line('e2e-shard (1, 8)', '  ✓   1 [chrome] › e2e/b.spec.ts:5:1 › on a board › long (48.0s)'),
      line('e2e-shard (1, 8)', '  ✓   2 [chrome] › e2e/b.spec.ts:9:1 › short (4.0s)'),
    ].join('\n')
    expect(parseTimingsLog(log)).toEqual({ 'e2e/b.spec.ts': { mean: 3, tests: { 'on a board › long': 60, skipped: 0 } } })
  })

  it('returns nothing for a log with no test lines', () => {
    expect(parseTimingsLog('nothing here')).toEqual({})
  })
})

describe('the workflow readers', () => {
  const workflow = `jobs:
  unit:
    strategy:
      matrix:
        shard: [1, 2]
  e2e-shard:
    strategy:
      matrix:
        shardIndex: [1, 2, 3]
        shardTotal: [3]
    env:
      PWTEST_SHARD_WEIGHTS: '5:7:9'
`

  it('reads the shard count and the weights of the browser shard job', () => {
    expect(shardTotalOf(workflow)).toBe(3)
    expect(weightsLineOf(workflow)).toEqual([5, 7, 9])
  })

  it('fails when there is no shard count', () => {
    expect(() => shardTotalOf('jobs:\n')).toThrow(/shardTotal/)
    expect(weightsLineOf('jobs:\n')).toBeUndefined()
  })
})
