import { useMemo } from 'react'
import { boardCode } from '../app/boardCode'
import { focusByHand } from '../app/drawerFocus'
import type { AppState } from '../app/state'
import { unsavedWords } from '../app/ui'
import { onMid } from '../app/useMid'
import { useCommands } from '../commands/context'
import { leaveView } from '../inspector/trail'

/** What the links of the Overview do. Each one sends the user to the map, so this is the one place that does it. */
export interface OverviewActions {
  /** Shows a part or a connection on the map, with the parts it is joined to, and the sidebar on it. */
  showOnMap(target: { type: 'component' | 'relationship'; id: string }): void
  /** Starts a walkthrough on the map. */
  play(scenarioId: string): void
  /** Goes back to the map at the step of a paused walkthrough, as the Continue of the walkthrough box does. */
  resume(walkthrough: NonNullable<AppState['walkthrough']>): void
  /** Shows the map with the sidebar on Notes. */
  openNotes(): void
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
      resume({ id, step }) {
        const { store, uiApi, shell, dispatch } = context()
        if (store) leaveView(store, uiApi)
        // A chosen thing is let go, and the panel that opened for it goes with it.
        uiApi.closeByItself()
        dispatch({ type: 'select', selection: { type: 'board' } })
        // A drawer is out of the way of the step, unless it holds words that are not saved.
        if (onMid() && !unsavedWords()) uiApi.setSidebarOpen(false)
        // Started anew and moved to its step, so the map frames the step, also after the reader moved the view.
        shell.playWalkthrough(id, { stay: true })
        dispatch({ type: 'walkthroughMoved', index: step })
        // The box was there all along, so it does not take the focus by itself.
        queueMicrotask(() => focusByHand(document.querySelector<HTMLElement>('[data-walk-main]')))
      },
      openNotes: () => boardCode().showNotes(context()),
    }),
    [context],
  )
}
