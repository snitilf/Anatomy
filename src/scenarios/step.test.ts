import { describe, expect, it } from 'vitest'
import { claudeCodeBoard, clone, urlShortenerBoard } from '../test/testBoards'
import { initialState } from '../app/state'
import { currentStep, mainCommand } from './step'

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

describe('the main thing to do, for a short press of Space', () => {
  const board = urlShortenerBoard()
  const last = board.scenarios[0]!.steps.length - 1
  const at = (step: number) => ({ ...initialState, board, walkthrough: { id: 's-create-link', step } })
  const part = { type: 'component', id: board.components[0]!.id } as const

  it('is the main button of the walkthrough: Next, Done on the last step, and Continue while it is aside', () => {
    expect(mainCommand(at(0))).toBe('walkthrough.next')
    expect(mainCommand(at(last))).toBe('walkthrough.close')
    expect(mainCommand({ ...at(0), selection: part })).toBe('goto.board')
  })

  it('is to put everything away when no walkthrough is there', () => {
    expect(mainCommand({ ...initialState, board })).toBe('zoom.fit')
    expect(mainCommand({ ...initialState, board, selection: part })).toBe('zoom.fit')
  })
})
