import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EASE_IN_OUT, EASE_OUT } from './curves'
import { DUR } from './motion'

/** The value of a token as tokens.css first defines it, which is the one with no mark on the root. */
const token = (name: string) => new RegExp(`\\n\\s*${name}:\\s*([^;]+);`).exec(readFileSync('src/styles/tokens.css', 'utf8'))?.[1]

describe('the motion of JavaScript', () => {
  it('takes the same times as the tokens', () => {
    for (const [name, ms] of Object.entries(DUR)) expect(token(`--dur-${name}`), name).toBe(`${ms}ms`)
  })

  it('takes the same curves as the tokens', () => {
    expect(token('--ease-out')).toBe(EASE_OUT)
    expect(token('--ease-in-out')).toBe(EASE_IN_OUT)
  })
})
