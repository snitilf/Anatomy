import type { Board } from '../board/schema'
import type { StepTarget } from './model'

/** Whether two steps light the same things. The order says nothing. */
export const sameLit = (a: readonly string[], b: readonly string[]): boolean => [...a].sort().join() === [...b].sort().join()

/** The step at a place of a walkthrough, named by what it says now. Undefined when there is no such step. */
export function stepTargetAt(board: Board, walkthrough: string, index: number): StepTarget | undefined {
  const steps = board.scenarios.find((s) => s.id === walkthrough)?.steps
  const step = steps?.[index]
  return steps && step ? { type: 'step', id: walkthrough, step: index, of: steps.length, caption: step.caption, highlight: [...step.highlight] } : undefined
}

/**
 * Where the step that was written about stands now, or undefined when it is gone. A step is followed by its caption, so
 * it is found again when steps are added or moved around it. One that was only reworded is found where it stood: the
 * walkthrough has as many steps as before, and the step there lights the same. Anything less sure counts as gone, so a
 * note never moves to another step without saying so.
 */
export function findStep(board: Board, target: StepTarget): number | undefined {
  const steps = board.scenarios.find((s) => s.id === target.id)?.steps
  if (!steps) return undefined
  const said = steps.flatMap((step, i) => (step.caption === target.caption ? [{ i, lit: sameLit(step.highlight, target.highlight) }] : []))
  if (said.length > 0) {
    // Of steps that say the same, one that lights the same, and then the nearest to where it stood.
    const [best] = said.sort((a, b) => Number(b.lit) - Number(a.lit) || Math.abs(a.i - target.step) - Math.abs(b.i - target.step))
    return best?.i
  }
  const there = steps[target.step]
  return steps.length === target.of && there && sameLit(there.highlight, target.highlight) ? target.step : undefined
}

/** The step as this revision holds it, or undefined when it is gone. */
export function currentTargetOf(board: Board, target: StepTarget): StepTarget | undefined {
  const index = findStep(board, target)
  return index === undefined ? undefined : stepTargetAt(board, target.id, index)
}
