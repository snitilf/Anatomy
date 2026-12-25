import { toast } from '../app/toast'
import type { AppStore, Dispatch } from '../app/store'
import { approvedMessage, roundApproved } from '../layer/round'

/** The words for an answer that is settled. */
export const KEPT = 'Answer kept'
export const DISMISSED = 'Answer dismissed'

/**
 * An action happens at once, such as a delete or an approve. The toast offers the way back. With the store, it closes once history moves on, so its Undo
 * never reaches a step before the one it names. `onUndo` runs just before its undo.
 */
export function deletedToast(message: string, dispatch: Dispatch, store?: AppStore, onUndo?: () => void) {
  const history = store?.getState().history
  let unsubscribe = () => {}
  const id = toast(message, {
    action: {
      label: 'Undo',
      onClick: () => {
        if (!store || store.getState().history === history) {
          onUndo?.()
          dispatch({ type: 'undo' })
        }
        unsubscribe()
      },
    },
    onDismiss: () => unsubscribe(),
    onAutoClose: () => unsubscribe(),
  })
  if (store)
    unsubscribe = store.subscribe((state) => {
      if (state.history !== history) {
        toast.dismiss(id)
        unsubscribe()
      }
    })
}

/** Approves the round of the open board, with the toast that undoes it. A second approve of the same round does nothing. */
export function approveRound(dispatch: Dispatch, store: AppStore) {
  const { board, layer, changes } = store.getState()
  if (!board || roundApproved(board, layer)) return
  const message = approvedMessage(changes)
  dispatch({ type: 'roundApproved' })
  deletedToast(message, dispatch, store)
}
