import { useMemo } from 'react'
import { leaveOverview } from '../inspector/trail'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUiApi } from '../app/ui'
import { showView } from '../app/viewActions'
import { useCommands } from '../commands/context'
import { commandById } from '../commands/list'

/** What the links of the Overview do. Each one sends the user to the map, so this is the one place that does it. */
export interface OverviewActions {
  /** Shows a part or a connection on the map, selected and zoomed to, with the sidebar on it. */
  showOnMap(target: { type: 'component' | 'relationship'; id: string }): void
  /** Starts a walkthrough on the map. */
  play(scenarioId: string): void
  /** Shows the map with the sidebar on Review. */
  openReview(): void
}

export function useOverviewActions(): OverviewActions {
  const boardId = useAppStore((s) => s.board?.id ?? '')
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const { run, context } = useCommands()
  return useMemo<OverviewActions>(
    () => ({
      showOnMap(target) {
        leaveOverview(store, ui)
        showView(ui, boardId, 'map')
        dispatch({ type: 'select', selection: target })
        ui.setSidebarOpen(true)
        ui.setTab('details')
        // After the map is in front and has drawn the selection.
        requestAnimationFrame(() => {
          if (store.getState().selection) run(commandById('zoom.selection'))
        })
      },
      play(scenarioId) {
        leaveOverview(store, ui)
        showView(ui, boardId, 'map')
        context().shell.playWalkthrough(scenarioId)
      },
      openReview() {
        leaveOverview(store, ui)
        showView(ui, boardId, 'map')
        ui.setSidebarOpen(true)
        ui.setTab('review')
      },
    }),
    [boardId, store, dispatch, ui, run, context],
  )
}
