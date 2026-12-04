import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = join(process.cwd(), 'docs/adr')
const records = readdirSync(dir)
  .filter((file) => /^\d{4}-[a-z0-9-]+\.md$/.test(file))
  .sort()
const index = readFileSync(join(dir, 'README.md'), 'utf8')
const read = (file: string) => readFileSync(join(dir, file), 'utf8')
const statusOf = (file: string) => read(file).split('\n')[2] ?? ''

describe('the decision records', () => {
  it('are each listed once in the index, in order, with a link to the file', () => {
    const rows = [...index.matchAll(/^\| \[(\d{4})\]\((\d{4}-[a-z0-9-]+\.md)\) \| (.*) \|$/gm)]
    expect(records.length).toBeGreaterThan(10)
    expect(rows.map((row) => row[2])).toEqual(records)
    for (const [, number = '', file = ''] of rows) expect(file.startsWith(`${number}-`), file).toBe(true)
  })

  it('have the shape the index names: a numbered title, a Status line, then Context, Decision, Alternatives and Consequences', () => {
    for (const file of records) {
      const lines = read(file).split('\n')
      expect(lines[0], file).toMatch(new RegExp(`^# ${file.slice(0, 4)}\\. \\S`))
      expect(lines[2], file).toMatch(/^Status: (?:accepted|superseded by \d{4})\b/)
      const headings = lines.filter((line) => line.startsWith('## '))
      for (const heading of ['## Context', '## Decision', '## Consequences']) expect(headings, `${file} needs ${heading}`).toContain(heading)
      expect(
        headings.some((heading) => /^## Alternatives(?: rejected)?$/.test(heading)),
        `${file} needs ## Alternatives`,
      ).toBe(true)
    }
  })

  it('mark a superseded record in the index, and name only records that exist in a Status line', () => {
    for (const file of records) {
      const status = statusOf(file)
      const by = /^Status: superseded by (\d{4})/.exec(status)?.[1]
      const row = index.split('\n').find((line) => line.includes(`](${file})`)) ?? ''
      if (by === undefined) expect(row, file).not.toMatch(/superseded/)
      else expect(row, file).toContain(`(superseded by ${by})`)
      for (const number of status.match(/\b\d{4}\b/g) ?? [])
        expect(
          records.some((record) => record.startsWith(`${number}-`)),
          `${file} names ${number}`,
        ).toBe(true)
    }
  })
})
