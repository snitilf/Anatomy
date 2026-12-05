import { describe, expect, it } from 'vitest'
import { claudeCodeBoard, clone, urlShortenerBoard } from '../layer/testBoards'
import { currentStep } from './step'

describe('the step that is playing', () => {
  it('lights the parts the step names, the connections it follows, and both ends of each', () => {
    const board = claudeCodeBoard()
    // Step 3 of "Fix a failing test" names the permission check, and follows the two lines that reach it.
    const step = currentStep({ board, walkthrough: { id: 'fix-a-failing-test', step: 2 } })!
    // The part the caption names.
    expect(step.lit.has('permission-check')).toBe(true)
    // The lines it follows keep their own ids, so they stay lit too.
    expect(step.lit.has('model-to-permission')).toBe(true)
    expect(step.lit.has('you-decide')).toBe(true)
    // The ends of the followed lines that the step does not name are lit just the same.
    expect(step.lit.has('model')).toBe(true)
    expect(step.lit.has('you')).toBe(true)
    // Nothing else is lit.
    expect(step.lit.size).toBe(5)
  })

  it('lights only what the step is about', () => {
    const board = urlShortenerBoard()
    // Step 2 of "Create a short link": the endpoint, the line to the generator, and the generator.
    const step = currentStep({ board, walkthrough: { id: 's-create-link', step: 1 } })!
    expect([...step.lit].sort()).toEqual(['create-endpoint', 'r-create-to-generator', 'code-generator'].sort())
  })

  it('lights nothing on a whole-board step', () => {
    const board = clone(urlShortenerBoard())
    board.scenarios[0]!.steps[0]!.highlight = []
    const step = currentStep({ board, walkthrough: { id: 's-create-link', step: 0 } })!
    expect(step.lit.size).toBe(0)
  })

  it('is nothing when no walkthrough plays, or the step is past the end', () => {
    const board = urlShortenerBoard()
    expect(currentStep({ board, walkthrough: undefined })).toBeUndefined()
    expect(currentStep({ board: undefined, walkthrough: { id: 's-create-link', step: 0 } })).toBeUndefined()
    expect(currentStep({ board, walkthrough: { id: 'no-such-walk', step: 0 } })).toBeUndefined()
    expect(currentStep({ board, walkthrough: { id: 's-create-link', step: 99 } })).toBeUndefined()
  })
})
