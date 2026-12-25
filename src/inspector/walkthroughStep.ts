import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { playingOf, type Selection } from '../app/state'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUi } from '../app/ui'
import { useCommands } from '../commands/context'
import type { StepTarget } from '../layer/model'
import { findStep, stepTargetAt } from '../layer/steps'

/** The step that is playing on the map, as a target for a note. */
export function usePlayingStepTarget(): StepTarget | undefined {
  const { board, walkthrough } = useAppStore(useShallow((s) => ({ board: s.board, walkthrough: playingOf(s) })))
  // The Overview has no walkthrough on it, so nothing written there is about a step.
  const overview = useUi((u) => u.view === 'overview')
  return useMemo(() => (overview || !board || !walkthrough ? undefined : stepTargetAt(board, walkthrough.id, walkthrough.step)), [overview, board, walkthrough])
}

/**
 * Leads back to a step: its walkthrough plays, at that step. `select` puts the board in the panel first, when a part is in
 * it. A step that is gone only does that.
 */
export function useGoToStep(): (target: StepTarget, select: (selection: Selection) => void) => void {
  const store = useAppStoreApi()
  const dispatch = useAppDispatch()
  const { context } = useCommands()
  return (target, select) => {
    const { board, selection } = store.getState()
    if (!board) return
    if (selection && selection.type !== 'board') select({ type: 'board' })
    const index = findStep(board, target)
    if (index === undefined) return
    context().shell.playWalkthrough(target.id, { stay: true })
    dispatch({ type: 'walkthroughMoved', index })
  }
}
