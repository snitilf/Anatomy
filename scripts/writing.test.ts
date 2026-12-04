import { describe, expect, it } from 'vitest'
import { trackedText } from './lib/tracked.ts'

const root = process.cwd()
const EM_DASH = '\u2014'

describe('the writing in the repository', () => {
  it('has no em dash in any tracked file: docs, code, strings, and comments', () => {
    const found = trackedText(root).flatMap(({ path, text }) =>
      text.split('\n').flatMap((line, index) => (line.includes(EM_DASH) ? [`${path}:${index + 1}`] : [])),
    )
    expect(found, 'use a plain dash, or rewrite the clause').toEqual([])
  })
})
