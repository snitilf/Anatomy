import type { Point } from '../layout/geometry'

/** The map as it moves along with one drag. */
export interface EdgePan {
  /** Whether the map has moved. */
  moved(): boolean
  /** Ends it. With `putBack` the view goes back to where it was, and counts as fitted again if it was. */
  end(putBack?: boolean): void
}

/**
 * Moves the map along while a held thing is near an edge of the free map (`followEdge`). Call it once the drag has begun,
 * with where it was pressed and where the pointer is now. `follow` puts the thing under the pointer after each step.
 */
export type StartEdgePan = (press: Point, at: Point, follow: (pointer: Point) => void) => EdgePan

/** Puts back what a gesture holds now: a card, a mark, a stroke, or the edge of the sidebar. */
let putBack: (() => void) | undefined

/** Call when a gesture starts. `cancel` puts the thing back. Call the result when the gesture ends. */
export function takeInHand(cancel: () => void): () => void {
  putBack = cancel
  return () => {
    if (putBack === cancel) putBack = undefined
  }
}

/** Whether a gesture holds something now. */
export const somethingInHand = () => putBack !== undefined

/** Puts back the thing in hand, before Escape does anything else. False when nothing is in hand. */
export function putBackInHand(): boolean {
  // Putting a thing back may also let it go, so what was in hand is read first.
  const cancel = putBack
  cancel?.()
  return cancel !== undefined
}
