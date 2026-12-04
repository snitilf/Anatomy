import { useMemo } from 'react'
import { selectQuietly } from '../app/drawerFocus'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUiApi } from '../app/ui'
import { showView } from '../app/viewActions'
import { useCommands } from '../commands/context'
import { commandById } from '../commands/list'
import { rowOfSelection, type RowRef } from './brief'
import { overviewMemory } from './memory'
import { pageOf, pickedTarget, sameSelection, setPicked } from './pageState'

/** What a row or a button of the page can do. The one-picked-row rule lives here and in `pageState.ts`. */
export interface RowActions {
  /** Picks the row: it becomes the one picked row and the app selects its target. Picking the picked row again clears the pick. */
  pick(row: RowRef): void
  /** Clears the pick, and the app's selection when it is still the picked row's target. */
  clear(): void
  /** Shows the row's target on the map, selected and zoomed to, with the sidebar on it. A row about the whole board stays. */
  openOnMap(row: RowRef): void
  /** Starts a walkthrough on the map. */
  play(scenarioId: string): void
  /** Opens a lesson dialog for a part. */
  openLesson(lessonId: string, partId: string): void
  /** Shows the map with the sidebar on Review, at the group with this title when it has one. */
  openReview(groupTitle?: string): void
  /** Opens the sidebar, as the key `]` does on the Overview. */
  openDetails(): void
}

/** Rows of the Overview send the user back to the map. This is the one place that does it. */
export function useRowActions(): RowActions {
  const boardId = useAppStore((s) => s.board?.id ?? '')
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const { run, context } = useCommands()
  return useMemo<RowActions>(() => {
    const leave = (row: string) => {
      overviewMemory(boardId).row = row
      showView(ui, boardId, 'map')
    }
    const clear = () => {
      const target = pickedTarget(boardId)
      const key = pageOf(boardId).picked
      const selection = store.getState().selection
      setPicked(boardId, null)
      if (key !== null && (target ? sameSelection(selection, target) : rowOfSelection(selection) === key)) dispatch({ type: 'select', selection: undefined })
    }
    return {
      pick(row) {
        if (pageOf(boardId).picked === row.key) return clear()
        setPicked(boardId, row)
        // Below 1100px the drawer does not open for a pick, so the keys and clicks can walk a list.
        if (row.target.type !== 'board') selectQuietly(row.target.type, row.target.id)
        dispatch({ type: 'select', selection: row.target })
      },
      clear,
      openOnMap(row) {
        const { target } = row
        if (target.type === 'board') return
        leave(row.key)
        dispatch({ type: 'select', selection: target })
        ui.setSidebarOpen(true)
        ui.setTab('details')
        // After the map is in front and has drawn the selection.
        requestAnimationFrame(() => {
          if (store.getState().selection) run(commandById(target.type === 'bundle' ? 'zoom.bundle' : 'zoom.selection'))
        })
      },
      play(scenarioId) {
        leave(`walk:${scenarioId}`)
        context().shell.playWalkthrough(scenarioId)
      },
      openLesson: (lessonId, partId) => ui.openLesson(lessonId, partId),
      openReview(groupTitle = '') {
        leave('needs:review')
        ui.setSidebarOpen(true)
        ui.setTab('review')
        requestAnimationFrame(() => {
          for (const g of document.querySelectorAll<HTMLElement>('[data-scroll] section[aria-label]'))
            if (g.getAttribute('aria-label') === groupTitle) g.scrollIntoView({ block: 'start' })
        })
      },
      openDetails: () => ui.setSidebarOpen(true),
    }
  }, [boardId, store, dispatch, ui, run, context])
}
