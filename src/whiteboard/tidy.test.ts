import { describe, expect, it } from 'vitest'
import { drawnLines, type DrawnLine } from '../test/drawnLines'
import { simplifyStroke } from '../layer/edits'
import { tidy, type Clean } from './tidy'

const CLEAR = new Set<DrawnLine['kind']>(['arrow', 'box', 'circle'])

/** What the pen makes of a line: each stroke in turn, with the one before it. */
function cleanOf(line: DrawnLine): Clean | undefined {
  // As they are saved.
  const strokes = line.strokes.map((stroke) => simplifyStroke(stroke))
  for (const [i, stroke] of strokes.entries()) {
    const clean = tidy(stroke, strokes[i - 1])
    if (clean) return clean
  }
  return undefined
}

/**
 * The first half tuned the measures of `tidy.ts`. The second half was read only after that, so it says how the pen does with lines
 * that it was not made for.
 */
describe.each([
  ['the half that tuned the measures', 11],
  ['the half that was kept back', 2027],
])('%s', (_, seed) => {
  const lines = drawnLines(seed)

  it('turns no letter, number, cross, line or scribble into a shape', () => {
    const others = lines.filter((l) => !CLEAR.has(l.kind))
    expect(others.length).toBeGreaterThan(150)
    expect(others.filter((l) => cleanOf(l)).map((l) => `${l.name}: ${cleanOf(l)?.kind}`)).toEqual([])
  })

  it('finds at least 95 of 100 arrows, boxes and circles, and never takes one for another', () => {
    const clear = lines.filter((l) => CLEAR.has(l.kind))
    expect(clear.length).toBeGreaterThan(80)
    expect(clear.filter((l) => cleanOf(l) && cleanOf(l)?.kind !== l.kind).map((l) => l.name)).toEqual([])
    const missed = clear.filter((l) => !cleanOf(l))
    expect(missed.length / clear.length, missed.map((l) => l.name).join('\n')).toBeLessThanOrEqual(0.05)
  })
})
