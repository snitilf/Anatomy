import { describe, expect, it } from 'vitest'
import { listedTests, parseTimingsLog, secondsOf, shardSeconds, shardTotalOf, weightsFor, weightsLineOf, type ListedSuite } from './lib/shardWeights.ts'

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
})

describe('parseTimingsLog', () => {
  const line = (job: string, text: string) => `${job}\tBrowser tests\t2026-12-02T14:00:00.0000000Z ${text}`

  it('takes the mean of the passed tests of each file in the shard jobs, in ms, s and m', () => {
    const log = [
      line('e2e-shard (1, 8)', '  ✓   1 [chrome] › e2e/a.spec.ts:10:3 › first (1.5s)'),
      line('e2e-shard (1, 8)', '  ✓   2 [chrome] › e2e/a.spec.ts:20:3 › second (500ms)'),
      line('e2e-shard (2, 8)', '  ✓   3 [chrome] › e2e/b.spec.ts:5:1 › long (1.2m)'),
      line('e2e-shard (2, 8)', '  -   4 [chrome] › e2e/b.spec.ts:9:1 › skipped'),
      line('e2e-shard (2, 8)', '  ✘   5 [chrome] › e2e/b.spec.ts:9:1 › failed (3.0s)'),
      line('e2e-browsers', '  ✓   6 [webkit] › e2e/journey.spec.ts:5:1 › other (9.0s)'),
      line('static', 'unrelated (4s)'),
    ].join('\n')
    expect(parseTimingsLog(log)).toEqual({ 'e2e/a.spec.ts': 1, 'e2e/b.spec.ts': 72 })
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
