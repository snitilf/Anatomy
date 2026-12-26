import type { CommandContext } from '../commands/types'
import { endTrail, leaveView, placeNow } from '../inspector/trail'
import { focusByHand, focusIfNone, leaveDrawer, mapItself, panelHeading } from './drawerFocus'
import { lastInputWasKeyboard } from './inputMode'
import { isThing, type Selection } from './state'
import type { Dispatch } from './store'
import { sidebarShown, unsavedWords, type UiApi } from './ui'
import { onMid } from './useMid'
import { showView } from './viewActions'

/**
 * Clears the selection, for Escape and for a click beside a part. A panel that opened by itself goes with what it opened
 * for. Focus stays in the panel when it stays, and else rests on the map itself.
 */
export function clearSelection(dispatch: Dispatch, ui: UiApi) {
  const inPanel = Boolean(document.activeElement?.closest('[aria-label="Sidebar"]'))
  endTrail(ui)
  // Before the choice goes, while the fields of the panel are still those of the thing.
  ui.closeByItself()
  dispatch({ type: 'select', selection: { type: 'board' } })
  // After React has drawn the click or key, still before the screen shows it: the heading that takes the focus is the one of the new view.
  queueMicrotask(() => {
    const heading = inPanel && sidebarShown(ui.store.getState(), onMid()) ? panelHeading() : null
    focusByHand(heading ?? mapItself() ?? panelHeading())
  })
}

/** Back from Notes to the details. A drawer that opened for Notes goes with it, unless it has a selection to show. */
export function closeNotes(ui: UiApi, selection: Selection | undefined) {
  const { drawer, drawerByUser } = ui.store.getState()
  endTrail(ui)
  ui.setTab('details')
  if (!onMid() || !drawer || drawerByUser || isThing(selection)) return
  leaveDrawer()
  ui.setSidebarOpen(false)
}

/** The same for Escape, which gives focus to the button of Notes. */
export function leaveNotes(ui: UiApi, selection: Selection | undefined) {
  closeNotes(ui, selection)
  focusByHand(document.querySelector<HTMLElement>('[data-notes-button]') ?? mapItself())
}

/** Escape with nothing left but a panel that opened by itself, or a drawer at mid width. */
export function closeDrawer(ui: UiApi) {
  if (ui.store.getState().byItself) {
    // The docked panel leaves the page, so the focus inside it goes to the map first.
    if (document.activeElement?.closest('#sidebar')) focusByHand(mapItself())
    ui.closeByItself()
  } else {
    leaveDrawer()
    ui.setSidebarOpen(false)
  }
  focusIfNone()
}

/**
 * Puts everything away and shows the whole board: the walkthrough ends, nothing is chosen, Notes closes, and the map is
 * framed, in one movement. Words in a note field are kept as a draft. Back still leads to the place in the walkthrough.
 */
export function putAllAway({ state, store, ui, uiApi, dispatch, camera }: CommandContext) {
  const left = state.walkthrough && store ? placeNow(state, ui) : undefined
  const glides = !lastInputWasKeyboard()
  if (onMid() && ui.byItself && !unsavedWords()) leaveDrawer()
  uiApi.closeByItself()
  if (onMid() && ui.drawer && !ui.drawerByUser && !ui.byItself) {
    leaveDrawer()
    uiApi.setSidebarOpen(false)
  }
  uiApi.setTab('details')
  if (left || isThing(state.selection)) dispatch({ type: 'select', selection: { type: 'board' }, alone: true })
  endTrail(uiApi, left)
  focusIfNone()
  // The box and the drawer cover the map, so the board is framed once React has drawn it without them, before the screen shows it.
  queueMicrotask(() => {
    // A control of the panel may have gone with what was put away, and had the focus.
    focusIfNone()
    camera?.zoom('fit', glides)
  })
}

/** Brings the map to the front, from a link of the Overview or from the search over it. Back returns to the page it was on. */
function toMap({ state, store, uiApi }: CommandContext) {
  if (store) leaveView(store, uiApi)
  showView(uiApi, state.board?.id, 'map')
  uiApi.setSidebarOpen(true)
}

/** Shows a thing that was chosen away from the map. From the Overview the map comes to the front, with the panel on the thing. */
export function showOnMap(c: CommandContext, selection: Selection) {
  if (c.ui.view !== 'map') toMap(c)
  // What the search found is asked for, so the panel is the user's, and it opens before the choice does.
  else c.uiApi.setSidebarOpen(true)
  c.dispatch({ type: 'select', selection, alone: true })
  c.uiApi.setTab('details')
}

/** Shows Notes in the panel beside the map. From the Overview, what was on the map before is not what the user asked for. */
export function showNotes(c: CommandContext) {
  if (c.ui.view !== 'map') {
    toMap(c)
    c.dispatch({ type: 'select', selection: { type: 'board' }, alone: true })
  }
  c.uiApi.setSidebarOpen(true)
  c.uiApi.setTab('notes')
}
