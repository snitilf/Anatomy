import { clsx } from 'clsx'
import { useEffect, useRef } from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { Tip } from '../app/Tip'
import { useUi, useUiApi } from '../app/ui'
import { useCutTitle } from '../app/useCutTitle'
import { showView } from '../app/viewActions'
import type { Board } from '../board/schema'
import { useCommands } from '../commands/context'
import { ArrowLeft, CaretRight, X } from '../icons/icons'
import { usePanel } from './panelContext'
import styles from './Sidebar.module.css'
import { backIndex, isLinkedFrom, pageKey, placeName, reopen, takePlace, trailStore, type Page, type Place } from './trail'

function usePage(): Page {
  const view = useUi((u) => u.view)
  const overview = useUi((u) => u.overviewView)
  const tab = useUi((u) => u.tab)
  const selection = useAppStore((s) => s.selection) ?? { type: 'board' }
  const walkthrough = useAppStore((s) => s.walkthrough)
  return { view, overview, tab, selection, walkthrough }
}

/**
 * Back to the page before this one, as an arrow and that page's name. A page of the panel that a link left for the Overview
 * is behind the Overview, so there the button stands on the page (`onPage`) and not in the panel.
 *
 * Back puts the page as it was. A change of view it has to make is one more entry of the browser's history, so the browser's
 * Back then returns to the view that was just left, and never touches the trail.
 */
export function Back({ onPage = false, className }: { onPage?: boolean; className?: string | undefined }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const { context } = useCommands()
  const places = useStore(trailStore(ui), (s) => s.places)
  const here = usePage()
  const { board, layer } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer })))
  const before = board && places[backIndex(places, here, board, layer)]
  const name = before ? placeName(before, board, layer, here.view) : ''
  const ref = useCutTitle<HTMLButtonElement>(`Back to ${name}`)
  if (!before || isLinkedFrom(before, here) !== onPage) return null
  const boardId = board.id

  /** The step that was playing when the page was left plays again, and one that was started since ends. */
  function restoreWalk({ walkthrough }: Place) {
    const playing = store.getState().walkthrough
    if (walkthrough) {
      if (playing?.id !== walkthrough.id) context().shell.playWalkthrough(walkthrough.id)
      dispatch({ type: 'walkthroughMoved', index: walkthrough.step })
    } else if (playing) dispatch({ type: 'walkthroughStopped' })
  }

  /** The page is on the screen again one frame after it is asked for, before it is painted: then what it takes from it. */
  function toOverview(place: Place, arrived: () => void) {
    restoreWalk(place)
    dispatch({ type: 'select', selection: place.selection })
    ui.setTab(place.tab)
    ui.showOverview(place.overview, undefined, place.overviewScroll)
    requestAnimationFrame(() => {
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
      const scroller = document.querySelector('#sidebar [data-scroll]')
      reopen(scroller, place.open)
      scroller?.scrollTo?.({ top: place.scroll })
      // From the Overview the panel may still show this page, so nothing in it has changed that would move the focus.
      scroller?.querySelector('h2')?.focus({ preventScroll: true })
      arrived()
    })
  }

  return (
    <button
      ref={ref}
      type="button"
      className={clsx(buttons.button, buttons.quiet, buttons.small, styles.back, className)}
      aria-label={`Back to ${name}`}
      onClick={() => {
        const arrived = takePlace(ui, before)
        if (before.view === 'overview') toOverview(before, arrived)
        else toMap(before, arrived)
      }}
    >
      <ArrowLeft size={14} />
      <span className={styles.clip} data-cut="">
        {name}
      </span>
    </button>
  )
}

/**
 * The head of the panel, which stays while the page under it scrolls: the way back at the left and the way out at the right.
 * Once the title has scrolled away, the name of the page stands beside Back. The board is the first page and has neither.
 */
export function PanelHead({ board }: { board: Board }) {
  const { close, headingRef, scrollRef } = usePanel()
  const layer = useAppStore((s) => s.layer)
  const here = usePage()
  const head = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const scroller = scrollRef?.current
    if (!scroller) return
    // A new page starts at its top, which scrolls too, so the head never keeps what the page before had.
    const follow = () => {
      const title = headingRef.current
      head.current?.toggleAttribute('data-scrolled', scroller.scrollTop > 0)
      head.current?.toggleAttribute('data-titled', !!title && title.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().top)
    }
    scroller.addEventListener('scroll', follow, { passive: true })
    return () => scroller.removeEventListener('scroll', follow)
  }, [headingRef, scrollRef])
  return (
    <div ref={head} className={styles.headRow}>
      <Back />
      {close && (
        <>
          {/* New with each page, so it starts out of sight. */}
          <span key={pageKey(here)} className={styles.here} data-page-name="" aria-hidden="true">
            <CaretRight size={12} />
            <span className={styles.clip}>{placeName({ ...here, view: 'map' }, board, layer, 'map')}</span>
          </span>
          <Tip label={close.label} keys="Esc">
            <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.large, buttons.icon)} aria-label={close.label} onClick={close.go}>
              <X size={14} />
            </button>
          </Tip>
        </>
      )}
    </div>
  )
}
