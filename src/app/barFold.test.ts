import { describe, expect, it } from 'vitest'
import { foldStage, STAGES, type Stage } from './barFold'

/** A bar that is `room` wide, where each step of the fold gives back some width, and a name that can be cut down to a least. */
function bar(room: number) {
  const gain: Record<Stage, number> = { word: 40, keys: 24, trail: 150, labels: 70 }
  let applied: Stage | undefined
  const steps: (Stage | undefined)[] = []
  const used = () => 900 - STAGES.slice(0, applied ? STAGES.indexOf(applied) + 1 : 0).reduce((sum, s) => sum + gain[s], 0)
  return {
    steps,
    measure: () => ({ cut: used() > room, spills: used() > room + 120 }),
    apply: (stage: Stage | undefined) => {
      applied = stage
      steps.push(stage)
    },
  }
}

describe('the fold of the top bar', () => {
  it('takes the steps in one order: the word, the key cap, the selection, then the labels of the places', () => {
    expect(STAGES).toEqual(['word', 'keys', 'trail', 'labels'])
  })

  it('stays loose while nothing is cut', () => {
    const b = bar(1000)
    expect(foldStage(b.measure, b.apply)).toBeUndefined()
    expect(b.steps).toEqual([undefined])
  })

  it('always starts from the loose layout, so a step comes back as soon as there is room', () => {
    const b = bar(700)
    foldStage(b.measure, b.apply)
    expect(b.steps[0]).toBeUndefined()
  })

  it('answers a cut name with the word and the key cap, and a row that spills with every step it needs', () => {
    // 900 wide when loose: 880 room is a little cut; the word is enough.
    const word = bar(870)
    expect(foldStage(word.measure, word.apply)).toBe('word')
    const keys = bar(850)
    expect(foldStage(keys.measure, keys.apply)).toBe('keys')
    // Past that only a row that spills asks for the selection and the labels.
    const spill = bar(600)
    expect(foldStage(spill.measure, spill.apply)).toBe('trail')
    const least = bar(400)
    expect(foldStage(least.measure, least.apply)).toBe('labels')
  })

  it('never takes a later step than the last one that was needed', () => {
    for (const room of [1000, 900, 860, 800, 700, 600, 500, 400, 300]) {
      const b = bar(room)
      const stage = foldStage(b.measure, b.apply)
      const taken = b.steps.filter((s): s is Stage => s !== undefined)
      expect(taken).toEqual(STAGES.slice(0, taken.length))
      expect(taken.at(-1)).toBe(stage)
    }
  })
})
