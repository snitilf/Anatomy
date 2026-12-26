import { sidebarShown } from '../app/ui'
import { onMid } from '../app/useMid'
import { showView } from '../app/viewActions'
import type { Board } from '../board/schema'
import type { CommandContext } from '../commands/types'
import type { Layer } from '../layer/model'
import { backIndex, isLinkedFrom, reopen, takePlace, trailStore, type Page, type Place } from './trail'

/** The page before this one: where Back leads, and whether that Back stands on the page of the Overview or in the panel. */
export function pageBefore(places: readonly Place[], here: Page, board: Board | undefined, layer: Layer | undefined) {
  const place = board && places[backIndex(places, here, board, layer)]
  return place && { place, onPage: isLinkedFrom(place, here) }
}

/** Where the Back on the Overview leads, while it can be seen there. A drawer that is open lies over it and goes first. */
export function overviewBack({ state, ui, uiApi }: CommandContext): Place | undefined {
  if (onMid() && ui.drawer) return undefined
  const here: Page = {
    view: ui.view,
    overview: ui.overviewView,
    tab: ui.tab,
    selection: state.selection ?? { type: 'board' },
    walkthrough: state.walkthrough,
  }
  const before = pageBefore(trailStore(uiApi).getState().places, here, state.board, state.layer)
  return before?.onPage ? before.place : undefined
}

/** The step that was playing when the page was left plays again, and one that was started since ends. */
function restoreWalk({ state: { walkthrough: playing }, dispatch, shell }: CommandContext, { walkthrough }: Place) {
  if (walkthrough) {
    if (playing?.id !== walkthrough.id) shell.playWalkthrough(walkthrough.id)
    dispatch({ type: 'walkthroughMoved', index: walkthrough.step })
  } else if (playing) dispatch({ type: 'walkthroughStopped' })
}

/** The page is on the screen again one frame after it is asked for, before it is painted: then what it takes from it. */
function toOverview(c: CommandContext, place: Place, arrived: () => void) {
  restoreWalk(c, place)
  c.dispatch({ type: 'select', selection: place.selection })
  c.uiApi.setTab(place.tab)
  c.uiApi.showOverview(place.overview, undefined, place.overviewScroll)
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('[data-overview-column] :is(h1, h2)')?.focus({ preventScroll: true })
    arrived()
  })
}

function toMap(c: CommandContext, place: Place, arrived: () => void) {
  showView(c.uiApi, c.state.board?.id, 'map')
  restoreWalk(c, place)
  // A panel that shows stays whose it was: Back inside one that opened by itself does not make it the user's.
  if (!sidebarShown(c.uiApi.store.getState(), onMid())) c.uiApi.setSidebarOpen(true)
  c.uiApi.setTab(place.tab)
  c.dispatch({ type: 'select', selection: place.selection })
  requestAnimationFrame(() => {
    const scroller = document.querySelector('#sidebar [data-scroll]')
    reopen(scroller, place.open)
    scroller?.scrollTo?.({ top: place.scroll })
    // From the Overview the panel may still show this page, so nothing in it has changed that would move the focus.
    scroller?.querySelector('h2')?.focus({ preventScroll: true })
    arrived()
  })
}

/**
 * Puts a page of the trail back as it was. A change of view it has to make is one more entry of the browser's history, so the
 * browser's Back then returns to the view that was just left, and never touches the trail.
 */
export function goBack(c: CommandContext, place: Place) {
  const arrived = takePlace(c.uiApi, place)
  if (place.view === 'overview') toOverview(c, place, arrived)
  else toMap(c, place, arrived)
}
