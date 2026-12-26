/**
 * The trail of the side panel: the pages it left, the newest last, so Back can return to each as it was. A page is Notes or
 * what is selected. The trail watches the state, so a page is added whatever changed it: a link in the panel, the map, search,
 * a key or a link on the Overview. It is never stored.
 *
 * Escape, the Close cross and a click on the empty map end the trail, because the user is done. A change of view alone, by
 * the Map and Overview buttons or the browser's Back, is no page of the panel and leaves the trail as it is. A walkthrough
 * that ends without being closed keeps its place in the trail, so Back brings the step back.
 */
import { createStore, type StoreApi } from 'zustand/vanilla'
import { selectionExists } from '../app/boardState'
import type { AppState, Selection } from '../app/state'
import type { AppStore } from '../app/store'
import type { OverviewView, UiApi, UiState } from '../app/ui'
import type { View } from '../app/view'
import type { Board } from '../board/schema'
import { bundleWords } from '../canvas/bundleWords'
import { bundleGroups } from '../canvas/bundles'
import { findItem } from '../layer/edits'
import { markName } from '../layer/markWords'
import type { Layer } from '../layer/model'
import { OVERVIEW_VIEWS } from '../overview/lists'

/** A page as it was left: what it showed, where it was read to, and what was open in it. */
export interface Place {
  view: View
  overview: OverviewView
  overviewScroll: UiState['overviewScroll']
  tab: UiState['tab']
  selection: Selection
  walkthrough: AppState['walkthrough']
  scroll: number
  /** Which folds and "Show more" of the page were open, in the order of the page. */
  open: boolean[]
}

interface TrailState {
  places: readonly Place[]
  /** Back is putting a page as it was: what changes now is that, and no new page. */
  restoring: boolean
}

interface Trail {
  store: StoreApi<TrailState>
  /** The page that the changes of this turn are leaving. */
  leaving?: Place | undefined
  /** It is kept even when the page does not change, as a link of the Overview leaves the Overview. */
  forced?: boolean | undefined
  /** The changes of this turn end the trail, so they add nothing to it. */
  ended?: boolean | undefined
}

/** More pages than anyone goes back through. */
const MOST = 50

const trails = new WeakMap<UiApi, Trail>()

function trailOf(ui: UiApi): Trail {
  let trail = trails.get(ui)
  if (!trail) trails.set(ui, (trail = { store: createStore<TrailState>(() => ({ places: [], restoring: false })) }))
  return trail
}

export const trailStore = (ui: UiApi) => trailOf(ui).store

/** Everything in the panel that opens and closes in place, in the order of the page. */
export const folds = (scroller: Element | null | undefined) => [...(scroller?.querySelectorAll<HTMLElement>('[aria-expanded]') ?? [])]

/** Where the user is, read from the state and from the page as it still shows. */
export function placeNow(state: AppState, ui: UiState): Place {
  const scroller = document.querySelector<HTMLElement>('#sidebar [data-scroll]')
  return {
    view: ui.view,
    overview: ui.overviewView,
    overviewScroll: ui.overviewScroll,
    tab: ui.tab,
    selection: state.selection ?? { type: 'board' },
    walkthrough: state.walkthrough,
    scroll: scroller?.scrollTop ?? 0,
    open: folds(scroller).map((el) => el.getAttribute('aria-expanded') === 'true'),
  }
}

export const pageKey = ({ tab, selection }: Page) => (tab === 'notes' ? 'notes' : selection.type === 'board' ? 'board' : `${selection.type}:${selection.id}`)

/** With nothing chosen, the map shows the board or a step of a walkthrough, which are two pages. */
const samePage = (a: Page, b: Page) =>
  a.view === b.view &&
  pageKey(a) === pageKey(b) &&
  (a.view === 'map' ? pageKey(a) !== 'board' || a.walkthrough?.id === b.walkthrough?.id : a.overview === b.overview)

/** A page whose thing is gone, such as a deleted drawing or a part that a new revision removed, is passed over. */
const stillThere = (place: Place, board: Board, layer: Layer | undefined) =>
  place.view === 'overview' || place.tab === 'notes' || place.selection.type === 'board' || selectionExists(board, layer, place.selection)

export type Page = Pick<Place, 'view' | 'overview' | 'tab' | 'selection' | 'walkthrough'>

/** The name of a drawing that has no words is only its kind. */
const wordless = ({ selection: s, tab }: Page, layer: Layer | undefined) => {
  const found = tab === 'details' && s.type === 'mark' && layer ? findItem(layer, s.id) : undefined
  return found?.type === 'mark' && found.item.note === undefined ? found.item.kind : undefined
}

/** One drawing with no words after another: Back would name the page that it stands on. */
const soundsLike = (place: Page, here: Page, layer: Layer | undefined) => {
  const kind = place.view === 'map' ? wordless(place, layer) : undefined
  return kind !== undefined && kind === wordless(here, layer)
}

/** Where Back goes from here: the index of the newest page that is there, is not the one in front and does not have its name, or -1. */
export const backIndex = (places: readonly Place[], here: Page, board: Board, layer: Layer | undefined) =>
  places.findLastIndex((place) => stillThere(place, board, layer) && !samePage(place, here) && !soundsLike(place, here, layer))

/** The Overview was opened by a link on this page of the panel, so Back stands on the Overview. */
export const isLinkedFrom = (place: Page, here: Page) => here.view === 'overview' && place.view === 'map' && pageKey(place) === pageKey(here)

/** What the Back button calls a page. Beside the Overview, a page of the panel goes by its own name. */
export function placeName(place: Page, board: Board, layer: Layer | undefined, from: View): string {
  // The first page of the Overview goes by the Overview's own name, which is what the user pressed to get there.
  if (place.view === 'overview' && from !== 'overview')
    return (place.overview !== 'goal' && OVERVIEW_VIEWS.find((v) => v.id === place.overview)?.label) || 'Overview'
  if (place.tab === 'notes') return 'Notes'
  const s = place.selection
  if (s.type === 'component') return board.components.find((c) => c.id === s.id)?.label ?? 'Part'
  if (s.type === 'group') return board.groups.find((g) => g.id === s.id)?.label ?? 'Group'
  if (s.type === 'relationship') return board.relationships.find((r) => r.id === s.id)?.label ?? 'Connection'
  if (s.type === 'mark') {
    const found = layer && findItem(layer, s.id)
    return found?.type === 'mark' ? (found.item.note ?? markName(found.item, board)) : 'Drawing'
  }
  if (s.type === 'bundle') {
    const pair = bundleGroups(board).find((p) => p.a === s.a && p.b === s.b)
    return pair ? bundleWords(board, pair).title : 'Connections'
  }
  return board.scenarios.find((w) => w.id === place.walkthrough?.id)?.title ?? 'Board'
}

/** The page that this turn leaves is added once the turn is over and the new page is known. */
function leave(trail: Trail, app: AppStore, ui: UiApi, place: Place) {
  trail.leaving = place
  queueMicrotask(() => {
    const left = trail.leaving
    const forced = trail.forced
    trail.leaving = trail.forced = undefined
    if (!left || (!forced && pageKey(left) === pageKey(placeNow(app.getState(), ui.store.getState())))) return
    const { places } = trail.store.getState()
    const last = places.at(-1)
    const kept = last && samePage(last, left) ? places.slice(0, -1) : places
    trail.store.setState({ places: [...kept.slice(1 - MOST), left] })
  })
}

const idle = (trail: Trail) => !trail.ended && !trail.leaving && !trail.store.getState().restoring

/** The user is done with what they were reading: Back has nothing to go back to, but a page that is to be `kept`. */
export function endTrail(ui: UiApi, kept?: Place) {
  const trail = trailOf(ui)
  trail.leaving = trail.forced = undefined
  trail.ended = true
  queueMicrotask(() => (trail.ended = undefined))
  trail.store.setState({ places: kept ? [kept] : [] })
}

/** Call before a link goes to the other view, so Back returns to this one, also where the page in the panel stays. */
export function leaveView(app: AppStore, ui: UiApi) {
  const trail = trailOf(ui)
  if (!idle(trail)) return
  trail.forced = true
  leave(trail, app, ui, placeNow(app.getState(), ui.store.getState()))
}

/**
 * Takes the page at this index off the trail, with all that came after it, to be put back. Until `arrived` is called, what
 * changes is that page coming back, and it adds nothing to the trail.
 */
export function takePlace(ui: UiApi, place: Place): () => void {
  const { store } = trailOf(ui)
  const { places } = store.getState()
  store.setState({ places: places.slice(0, places.lastIndexOf(place)), restoring: true })
  return () => store.setState({ restoring: false })
}

/**
 * Opens and closes what the page had open. In the order of the page, so what a fold holds is there by the time its turn comes.
 */
export function reopen(scroller: Element | null | undefined, open: readonly boolean[]) {
  open.forEach((wanted, i) => {
    const fold = folds(scroller)[i]
    if (fold && (fold.getAttribute('aria-expanded') === 'true') !== wanted) fold.click()
  })
}

/** Keeps the trail of this board up to date. Returns what stops it. */
export function watchTrail(app: AppStore, ui: UiApi): () => void {
  const trail = trailOf(ui)
  const stopApp = app.subscribe((state, before) => {
    if (state.board?.id !== before.board?.id) return endTrail(ui)
    if (trail.store.getState().restoring) return
    // A click on the map under a tool ends the trail as the Close cross does.
    const cleared = state.selection?.type === 'board' && before.selection !== state.selection && ui.store.getState().tool !== 'select'
    if (cleared) endTrail(ui)
    else if (state.selection !== before.selection && idle(trail)) leave(trail, app, ui, placeNow(before, ui.store.getState()))
  })
  const stopUi = ui.store.subscribe((state, before) => {
    if (state.tab !== before.tab && idle(trail)) leave(trail, app, ui, placeNow(app.getState(), before))
  })
  return () => {
    stopApp()
    stopUi()
    endTrail(ui)
  }
}
