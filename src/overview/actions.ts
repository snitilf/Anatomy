import { useMemo } from 'react'
import { boardCode } from '../app/boardCode'
import { useCommands } from '../commands/context'
import { leaveView } from '../inspector/trail'

/** What the links of the Overview do. Each one sends the user to the map, so this is the one place that does it. */
export interface OverviewActions {
  /** Shows a part or a connection on the map, with the parts it is joined to, and the sidebar on it. */
  showOnMap(target: { type: 'component' | 'relationship'; id: string }): void
  /** Starts a walkthrough on the map. */
  play(scenarioId: string): void
  /** Shows the map with the sidebar on Review. */
  openReview(): void
}

export function useOverviewActions(): OverviewActions {
  const { context } = useCommands()
  return useMemo<OverviewActions>(
    () => ({
      showOnMap: (target) => boardCode().showOnMap(context(), target),
      play(scenarioId) {
        const { store, uiApi, shell } = context()
        if (store) leaveView(store, uiApi)
        shell.playWalkthrough(scenarioId)
      },
      openReview: () => boardCode().showReview(context()),
    }),
    [context],
  )
}
