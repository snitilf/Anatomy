import { endTrail } from '../inspector/trail'
import { focusByHand, focusIfNone, leaveDrawer, mapItself, panelHeading } from './drawerFocus'
import type { Selection } from './state'
import type { Dispatch } from './store'
import { sidebarShown, type UiApi } from './ui'
import { onMid } from './useMid'

const somethingPicked = (s: Selection | undefined) => s !== undefined && s.type !== 'board'

/**
 * Clears the selection, for Escape and for a click beside a part. A drawer that opened by itself goes with what it opened
 * for, unless Review is in it. Focus stays in the panel when it was there, and else rests on the map itself.
 */
export function clearSelection(dispatch: Dispatch, ui: UiApi) {
  const { drawerByUser, tab } = ui.store.getState()
  const inPanel = Boolean(document.activeElement?.closest('[aria-label="Sidebar"]'))
  endTrail(ui)
  dispatch({ type: 'select', selection: { type: 'board' } })
  if (onMid() && !drawerByUser && tab !== 'review') ui.setSidebarOpen(false)
  // After React has drawn the click or key, still before the screen shows it: the heading that takes the focus is the one of the new view.
  queueMicrotask(() => {
    const heading = inPanel && sidebarShown(ui.store.getState(), onMid()) ? panelHeading() : null
    focusByHand(heading ?? mapItself() ?? panelHeading())
  })
}

/** Back from Review to the details. A drawer that opened for Review goes with it, unless it has a selection to show. */
export function closeReview(ui: UiApi, selection: Selection | undefined) {
  const { drawer, drawerByUser } = ui.store.getState()
  endTrail(ui)
  ui.setTab('details')
  if (!onMid() || !drawer || drawerByUser || somethingPicked(selection)) return
  leaveDrawer()
  ui.setSidebarOpen(false)
}

/** The same for Escape, which gives focus to the button of Review. */
export function leaveReview(ui: UiApi, selection: Selection | undefined) {
  closeReview(ui, selection)
  focusByHand(document.querySelector<HTMLElement>('[data-review-button]') ?? mapItself())
}

/** Escape with nothing left but a drawer at mid width. */
export function closeDrawer(ui: UiApi) {
  leaveDrawer()
  focusIfNone()
  ui.setSidebarOpen(false)
}
