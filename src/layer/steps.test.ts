import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { buildFeedback } from '../feedback/build'
import { addNote } from './edits'
import { emptyLayer } from './model'
import { layerSchema } from './schema'
import { noteStatus } from './status'
import { findStep, stepTargetAt } from './steps'
import { refundBoard } from '../test/testBoards'

const now = new Date('2026-01-01T00:00:00.000Z')
const walkthrough = refundBoard().scenarios[0]!
const target = stepTargetAt(refundBoard(), walkthrough.id, 1)!

/** The board with the steps of its first walkthrough changed. */
function revised(change: (steps: Board['scenarios'][number]['steps']) => void): Board {
  const board = structuredClone(refundBoard())
  board.revision += 1
  change(board.scenarios[0]!.steps)
  return board
}

const added = { caption: 'A step that is new.', highlight: [] }
const noted = () => addNote(emptyLayer(refundBoard().id), refundBoard(), { kind: 'note', text: 'why', target }, now, 'note-aaaaaa')
const item = (board: Board) => buildFeedback(board, noted(), { id: 'feedback-aaaaaa', now }).feedback.items[0]!

describe('a note on a walkthrough step', () => {
  it('stays with its step when a step is added before it, or the steps are moved', () => {
    expect(
      findStep(
        revised((steps) => steps.unshift(added)),
        target,
      ),
    ).toBe(2)
    expect(
      findStep(
        revised((steps) => steps.reverse()),
        target,
      ),
    ).toBe(walkthrough.steps.length - 2)
  })

  it('is found where it stood when only its words changed, and says that they did', () => {
    const board = revised((steps) => (steps[1]!.caption = 'Other words.'))
    expect(findStep(board, target)).toBe(1)
    expect(noteStatus(board, noted().notes[0]!)).toBe('possibly-outdated')
  })

  it('does not move to another step when its own is gone', () => {
    const board = revised((steps) => steps.splice(1, 1))
    expect(findStep(board, target)).toBeUndefined()
    expect(noteStatus(board, noted().notes[0]!)).toBe('needs-relinking')
  })

  it('is kept by the layer format as written', () => {
    expect(layerSchema.parse(noted()).notes[0]!.target).toEqual(target)
  })

  it('tells the agent the step, its caption, and its parts', () => {
    const about = item(refundBoard())
    expect(about).toMatchObject({
      about: {
        type: 'step',
        id: walkthrough.id,
        walkthrough: walkthrough.title,
        step: 2,
        caption: walkthrough.steps[1]!.caption,
      },
    })
    expect(about.type === 'note' && about.about.type === 'step' && about.about.parts.length).toBeGreaterThan(0)
  })

  it('tells the agent what the step said, when it changed or left', () => {
    const reworded = item(revised((steps) => (steps[1]!.caption = 'Other words.')))
    expect(reworded).toMatchObject({
      status: 'possibly-outdated',
      about: { caption: 'Other words.' },
      snapshot: { caption: target.caption },
    })
    const gone = item(revised((steps) => steps.splice(1, 1)))
    expect(gone).toMatchObject({
      status: 'needs-relinking',
      about: { type: 'step', caption: target.caption },
    })
  })
})
