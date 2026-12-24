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
