import { clsx } from 'clsx'
import { ChevronLeft } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { forgetOpener, takeQuiet } from '../app/drawerFocus'
import { Segmented, type SegmentedOption } from '../app/Segmented'
import type { Selection } from '../app/state'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { dockedOpen, SIDEBAR, useUi, useUiApi } from '../app/ui'
import { useMid } from '../app/useMid'
import { findItem } from '../layer/edits'
import type { Layer, StepTarget, Target } from '../layer/model'
import { currentTargetOf } from '../layer/steps'
import type { Board } from '../board/schema'
import { useDrafts } from '../app/drafts'
import { reviewCounts } from '../notes/review'
import { BundleView } from './BundleView'
import { ConnectionView } from './ConnectionView'
import { BoardView } from './BoardView'
import { PanelContext } from './panelContext'
import { PartView } from './PartView'
import { Composer } from './notes'
import { Review, ReviewFooter } from './Review'
import { useSpotlightReset } from './spotlight'
import styles from './Sidebar.module.css'
import { usePlayingStepTarget } from './walkthroughStep'
import { MarkView } from './YoursViews'

const selectionKey = (s: Selection | undefined) => (s && s.type !== 'board' ? `${s.type}:${s.id}` : 'board')

/** Whether the focus is in a text field inside the panel. */
function writingIn(panel: Element | null): boolean {
  const active = document.activeElement
  return panel !== null && active !== null && panel.contains(active) && active.matches('textarea, input, [contenteditable="true"]')
}

/**
 * What a note written in the panel is about: the part or connection shown, else the walkthrough step on the map, else the
 * board. A user's own item has its own note field.
 */
function composerTarget(board: Board | undefined, layer: Layer | undefined, s: Selection | undefined, step: StepTarget | undefined): Target | undefined {
  if (!board) return undefined
  // A bundle is many connections, so a note has no one to be about.
  if (s?.type === 'bundle') return undefined
  if (s?.type === 'component' && board.components.some((c) => c.id === s.id)) return { type: 'component', id: s.id }
  if (s?.type === 'relationship' && board.relationships.some((r) => r.id === s.id)) return { type: 'relationship', id: s.id }
  if (s && layer && s.type === 'mark' && findItem(layer, s.id)) return undefined
  return step ?? { type: 'board' }
}

const KIND_WORD = { board: 'Board', component: 'Part', relationship: 'Connection', mark: 'Mark', bundle: 'Bundle' } as const

/** The view for the selection: the overview, a part, a connection, or something the user made. */
function Details() {
  const { board, selection, layer } = useAppStore(useShallow((s) => ({ board: s.board, selection: s.selection, layer: s.layer })))
  if (!board) return null
  const s = selection
  if (s?.type === 'component') {
    const c = board.components.find((x) => x.id === s.id)
    if (c) return <PartView board={board} component={c} />
  } else if (s?.type === 'bundle') {
    return <BundleView key={s.id} board={board} a={s.a} b={s.b} />
  } else if (s?.type === 'relationship') {
    const r = board.relationships.find((x) => x.id === s.id)
    if (r) return <ConnectionView board={board} relationship={r} />
  } else if (s && layer && s.type === 'mark') {
    const found = findItem(layer, s.id)
    if (found?.type === 'mark') return <MarkView key={s.id} board={board} mark={found.item} />
  }
  return <BoardView board={board} />
}

/** The pinned header row (40px), the scrollable content, and the pinned composer or review footer. */
function Body() {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const tab = useUi((u) => u.tab)
  const { board, layer, changes, selection } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer, changes: s.changes, selection: s.selection })))
  const counts = useMemo(() => reviewCounts(board, layer, changes), [board, layer, changes])
  // A draft waits in Review too, so the tab is there for one. It asks for no decision, so the badge does not count it.
  const { drafts } = useDrafts()
  const hasReview = counts.total > 0 || drafts.length > 0
  const reviewing = hasReview && tab === 'review'
  const scrollRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusNext = useRef(false)
  const fromReview = useRef(false)
  const [recentNoteId, setRecentNoteId] = useState<string | undefined>(undefined)
  const key = selectionKey(selection)
  // A row that goes away takes its spotlight with it.
  useSpotlightReset(key, tab, layer, board)

  // A choice made inside the panel replaces its content, so focus moves to the new heading.
  // A choice made in Review selects on the map and stays in Review.
  const choose = useCallback(
    (next: Selection) => {
      if (store.getState().board === undefined) return
      if (ui.store.getState().tab === 'review') fromReview.current = true
      else focusNext.current = true
      dispatch({ type: 'select', selection: next })
    },
    [dispatch, store, ui],
  )

  const flashTimer = useRef<number | undefined>(undefined)
  const noteAdded = useCallback((id: string) => {
    setRecentNoteId(id)
    if (flashTimer.current !== undefined) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => {
      setRecentNoteId((current) => (current === id ? undefined : current))
      flashTimer.current = undefined
    }, 600)
  }, [])
  useEffect(
    () => () => {
      if (flashTimer.current !== undefined) window.clearTimeout(flashTimer.current)
    },
    [],
  )

  // A selection made anywhere else, such as on the map, shows its details.
  const lastKey = useRef(key)
  useEffect(() => {
    if (lastKey.current === key) return
    lastKey.current = key
    setRecentNoteId(undefined)
    if (fromReview.current) fromReview.current = false
    else ui.setTab('details')
  }, [key, ui])

  // A new selection or a new board starts the details at the top of the panel.
  useEffect(() => {
    if (!reviewing) scrollRef.current?.scrollTo?.({ top: 0 })
  }, [key, board?.id, reviewing])

  // A new revision starts either tab at the top, where the view says what changed, unless the user is writing in the
  // panel: then the field stays where it is. A change to the user's own items keeps the revision, so it never moves.
  const revision = board?.revision
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || revision === undefined || writingIn(scroller.parentElement)) return
    scroller.scrollTo?.({ top: 0 })
  }, [revision])

  // A change of view made from inside the panel is also said aloud, because the heading it focuses is not a control.
  const [announced, setAnnounced] = useState('')
  useEffect(() => {
    if (!focusNext.current) return
    focusNext.current = false
    headingRef.current?.focus()
    const text = headingRef.current?.textContent
    setAnnounced(text ? `${KIND_WORD[selection?.type ?? 'board']}, ${text}` : '')
  }, [key, selection?.type])

  const panel = useMemo(() => ({ choose, headingRef, scrollRef, recentNoteId, noteAdded }), [choose, recentNoteId, noteAdded])
  const content = reviewing ? <Review /> : <Details />
  // A new revision ends the walkthrough. While the user writes on a step, the field stays on that step.
  const playing = usePlayingStepTarget()
  const [writingOn, setWritingOn] = useState<StepTarget>()
  const step = playing ?? (writingOn && board ? currentTargetOf(board, writingOn) : undefined)
  const target = composerTarget(board, layer, selection, step)
  const canBack = !reviewing && selection !== undefined && selection.type !== 'board'
  const tabOptions: readonly SegmentedOption<'details' | 'review'>[] = useMemo(
    () => [
      { value: 'details', label: 'Details' },
      { value: 'review', label: 'Review', ...(counts.decisions > 0 ? { count: counts.decisions } : {}) },
    ],
    [counts.decisions],
  )
  return (
    <PanelContext.Provider value={panel}>
      <div className={styles.top}>
        <div className={styles.where}>
          {canBack ? (
            <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small, styles.back)} onClick={() => choose({ type: 'board' })}>
              <ChevronLeft size={14} strokeWidth={1.5} aria-hidden="true" />
              Board
            </button>
          ) : reviewing ? (
            // The Review panel's title, so its groups sit under an h2 like those of every other view.
            <h2 className={styles.here} tabIndex={-1}>
              Review
            </h2>
          ) : (
            <span className={styles.here}>Board</span>
          )}
        </div>
        {hasReview && (
          <Segmented
            kind="tabs"
            size="sm"
            label="Sidebar"
            value={reviewing ? 'review' : 'details'}
            options={tabOptions}
            onChange={(value) => ui.setTab(value)}
          />
        )}
      </div>
      <div ref={scrollRef} className={styles.scroll} data-scroll="">
        <div key={reviewing ? 'review' : key} className={styles.content}>
          {content}
        </div>
      </div>
      {reviewing ? (
        <ReviewFooter />
      ) : (
        target && (
          <Composer
            key={`${target.type}:${'id' in target ? target.id : ''}`}
            target={target}
            onFocusChange={(focused) => setWritingOn(focused && target.type === 'step' ? target : undefined)}
          />
        )
      )}
      <div className="sr-only" aria-live="polite">
        {announced}
      </div>
    </PanelContext.Provider>
  )
}

/** The left edge of the sidebar: drag to resize, double-click to reset, or use the arrow keys. */
function ResizeHandle() {
  const ui = useUiApi()
  const width = useUi((u) => u.sidebar.width)
  const drag = useRef<{ x: number; width: number; main: HTMLElement | null; last: number } | undefined>(undefined)

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, width, main: event.currentTarget.closest('main'), last: width }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const next = Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, d.width - (event.clientX - d.x))))
    d.last = next
    // Written straight to the layout while the pointer moves. The store, and storage, take it on release.
    d.main?.style.setProperty('--sidebar-width', `${next}px`)
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = undefined
    if (d) ui.setSidebarWidth(d.last)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16
    if (event.key === 'ArrowLeft') ui.setSidebarWidth(width + step)
    else if (event.key === 'ArrowRight') ui.setSidebarWidth(width - step)
    else if (event.key === 'Home') ui.setSidebarWidth(SIDEBAR.max)
    else if (event.key === 'End') ui.setSidebarWidth(SIDEBAR.min)
    else return
    event.preventDefault()
  }
  return (
    <div
      className={styles.resize}
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width"
      aria-valuemin={SIDEBAR.min}
      aria-valuemax={SIDEBAR.max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => ui.setSidebarWidth(SIDEBAR.width)}
      onKeyDown={onKeyDown}
    />
  )
}

/**
 * At mid width a part chosen anywhere opens the drawer. The board does not, and neither does a choice during a walkthrough,
 * where the bar has the step, or one made quietly: a card picked up to drag it, or a mark just drawn.
 */
function DrawerFollowsSelection() {
  const ui = useUiApi()
  const key = useAppStore((s) => selectionKey(s.selection))
  const playing = useAppStore((s) => s.walkthrough !== undefined)
  const previous = useRef(key)
  useEffect(() => {
    if (previous.current === key) return
    previous.current = key
    if (takeQuiet(key) || key === 'board' || playing) return
    forgetOpener()
    ui.setSidebarOpen(true)
  }, [key, playing, ui])
  return null
}

/** The right sidebar on a wide screen, and a drawer over the map below it. It is the same on the Map and on the Overview. */
export function Sidebar() {
  const open = useUi(dockedOpen)
  const drawer = useUi((u) => u.drawer)
  const instant = useUi((u) => u.drawerInstant)
  const mid = useMid()
  if (mid)
    return (
      <aside
        id="sidebar"
        className={clsx(styles.panel, styles.drawer)}
        aria-label="Sidebar"
        data-testid="inspector"
        data-drawer=""
        data-open={drawer || undefined}
        data-instant={instant || undefined}
        inert={!drawer}
      >
        <ResizeHandle />
        <Body />
        <DrawerFollowsSelection />
      </aside>
    )
  if (!open) return null
  return (
    <aside id="sidebar" className={styles.panel} aria-label="Sidebar" data-testid="inspector">
      <ResizeHandle />
      <Body />
    </aside>
  )
}
