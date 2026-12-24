import { clsx } from 'clsx'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { showView } from '../app/viewActions'
import { useCommands } from '../commands/context'
import { ArrowLeft } from '../icons/icons'
import styles from './Sidebar.module.css'
import { backIndex, overviewScrollers, placeName, reopen, takePlace, trailStore, type Place } from './trail'

/**
 * The way back to the page the panel showed before, as an arrow and that page's name. Its row is on every page, so the title
 * under it stays where it is whether Back shows or not.
 *
 * Back puts the page as it was. A change of view it has to make is one more entry of the browser's history, so the browser's
 * Back then returns to the view that was just left, and never touches the trail.
 */
export function BackRow({ scrollRef, onArrive }: { scrollRef: React.RefObject<HTMLDivElement | null>; onArrive: () => void }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const { context } = useCommands()
  const places = useStore(trailStore(ui), (s) => s.places)
  const view = useUi((u) => u.view)
  const overview = useUi((u) => u.overviewView)
  const tab = useUi((u) => u.tab)
  const { board, layer, selection } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer, selection: s.selection })))
  if (!board) return null
  const boardId = board.id
  const index = backIndex(places, { view, overview, tab, selection: selection ?? { type: 'board' } }, board, layer)
  const before = places[index]
  const name = before && placeName(before, board, layer)

  /** The step that was playing when the page was left plays again, and one that was started since ends. */
  function restoreWalk({ walkthrough }: Place) {
    const playing = store.getState().walkthrough
    if (walkthrough) {
      if (playing?.id !== walkthrough.id) context().shell.playWalkthrough(walkthrough.id)
      dispatch({ type: 'walkthroughMoved', index: walkthrough.step })
    } else if (playing) dispatch({ type: 'walkthroughStopped' })
  }

  /** The page is on the screen again one frame after it is asked for, before it is painted: then its folds and its place. */
  function toOverview(place: Place, arrived: () => void) {
    restoreWalk(place)
    dispatch({ type: 'select', selection: place.selection })
    ui.setTab(place.tab)
    ui.showOverview(place.overview)
    requestAnimationFrame(() => {
      overviewScrollers().forEach((el, i) => (el.scrollTop = place.overviewScroll[i] ?? 0))
      document.querySelector<HTMLElement>('[data-overview-column] :is(h1, h2)')?.focus({ preventScroll: true })
      arrived()
    })
  }

  function toMap(place: Place, arrived: () => void) {
    showView(ui, boardId, 'map')
    restoreWalk(place)
    ui.setSidebarOpen(true)
    ui.setTab(place.tab)
    dispatch({ type: 'select', selection: place.selection })
    requestAnimationFrame(() => {
      reopen(scrollRef.current, place.open)
      scrollRef.current?.scrollTo?.({ top: place.scroll })
      onArrive()
      arrived()
    })
  }

  return (
    <div className={styles.backRow}>
      {before && (
        <button
          type="button"
          className={clsx(buttons.button, buttons.quiet, buttons.small, styles.back)}
          aria-label={`Back to ${name}`}
          title={`Back to ${name}`}
          onClick={() => {
            const arrived = takePlace(ui, before)
            if (before.view === 'overview') toOverview(before, arrived)
            else toMap(before, arrived)
          }}
        >
          <ArrowLeft size={14} />
          <span className={styles.backName}>{name}</span>
        </button>
      )}
    </div>
  )
}
