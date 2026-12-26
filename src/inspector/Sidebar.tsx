import { clsx } from 'clsx'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { takeQuiet } from '../app/drawerFocus'
import { takeInHand } from '../app/inHand'
import { lastInputWasKeyboard } from '../app/inputMode'
import { EASE_OUT } from '../app/curves'
import { DUR } from '../app/motion'
import { toast } from '../app/toast'
import { isNewDraft, useDrafts } from '../app/drafts'
import { useOnDemand } from '../app/onDemand'
import { isThing, type Selection } from '../app/state'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { dockedOpen, SIDEBAR, useSidebarWidth, useUi, useUiApi, widestSidebar } from '../app/ui'
import { onMid, useMid } from '../app/useMid'
import { closeNotes } from '../app/stepBack'
import { prefersStillness, SIDEBAR_MOVES, type SidebarMove } from '../canvas/cameraContext'
import { findItem } from '../layer/edits'
import type { Layer, StepTarget, Target } from '../layer/model'
import { currentTargetOf } from '../layer/steps'
import { groupTarget, sameTarget, stepPlace } from '../notes/targets'
import type { Board } from '../board/schema'
import { PanelHead } from './BackRow'
import { BundleView } from './BundleView'
import { ConnectionView } from './ConnectionView'
import { GroupView } from './GroupView'
import { BoardView } from './BoardView'
import { PanelContext } from './panelContext'
import { PartView } from './PartView'
import { picture } from './picture'
import { Composer } from './notes'
import { ViewSwap } from './ViewSwap'
import { useSpotlightReset } from './spotlight'
import { endTrail, trailStore, watchTrail } from './trail'
import styles from './Sidebar.module.css'
import { usePlayingStepTarget } from './walkthroughStep'
import { MarkView } from './YoursViews'
import { notesScript, sendFootScript } from './loadNotes'

/** The notes and their Send are not in the first script: they load when the bar shows its button. */
const { Component: NotesPage } = notesScript
const { Component: SendFoot } = sendFootScript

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
  if (s?.type === 'group' && board.groups.some((g) => g.id === s.id)) return groupTarget(board, s.id)
  if (s?.type === 'component' && board.components.some((c) => c.id === s.id)) return { type: 'component', id: s.id }
  if (s?.type === 'relationship' && board.relationships.some((r) => r.id === s.id)) return { type: 'relationship', id: s.id }
  if (s && layer && s.type === 'mark' && findItem(layer, s.id)) return undefined
  return step ?? { type: 'board' }
}

/**
 * The step that the note field is about: the one on the map. Half a note stays in the field when its walkthrough ends, and the
 * field stays on its step, until the words are added or deleted or the user goes elsewhere (`shown` is false). The words
 * themselves say so, and not the focus, which is also gone when the user is in another window.
 */
function useStepOfField(shown: boolean): StepTarget | undefined {
  const store = useAppStoreApi()
  const { board, layer } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer })))
  const { drafts } = useDrafts()
  const onMap = useUi((u) => u.view === 'map')
  const playing = usePlayingStepTarget()
  const [last, setLast] = useState<StepTarget>()
  const begun = last && board && layer && drafts.some((d) => isNewDraft(d, layer) && sameTarget(board, d.target, last))
  const held = begun && shown && onMap ? last : undefined
  if ((playing ?? held) !== last) setLast(playing ?? held)
  const now = held && board && currentTargetOf(board, held)
  const lost = playing || now ? undefined : held
  useEffect(() => {
    const { previousBoard } = store.getState()
    if (!lost || !previousBoard) return
    toast(`${stepPlace(previousBoard, lost)} was removed. Your words are in Notes.`)
  }, [lost, store])
  return playing ?? now
}

const KIND_WORD = { board: 'Board', component: 'Part', group: 'Group', relationship: 'Connection', mark: 'Mark', bundle: 'Bundle' } as const

/** The view for the selection: the overview, a part, a connection, or something the user made. */
function Details() {
  const { board, selection, layer } = useAppStore(useShallow((s) => ({ board: s.board, selection: s.selection, layer: s.layer })))
  if (!board) return null
  const s = selection
  if (s?.type === 'component') {
    const c = board.components.find((x) => x.id === s.id)
    if (c) return <PartView board={board} component={c} />
  } else if (s?.type === 'group') {
    const place = board.groups.findIndex((g) => g.id === s.id)
    if (place >= 0) return <GroupView board={board} place={place} />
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

/** The scrollable content, with its change of view, and the pinned composer or Send. */
function Body() {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const tab = useUi((u) => u.tab)
  const { board, layer, selection } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer, selection: s.selection })))
  const reading = tab === 'notes'
  const scrollRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusNext = useRef(false)
  const fromNotes = useRef(false)
  const [recentNoteId, setRecentNoteId] = useState<string | undefined>(undefined)
  const key = selectionKey(selection)
  // A row that goes away takes its spotlight with it.
  useSpotlightReset(key, tab, layer, board)

  // A choice made inside the panel replaces its content, so focus moves to the new heading.
  // A choice made in Notes selects on the map and stays in Notes.
  const choose = useCallback(
    (next: Selection) => {
      if (store.getState().board === undefined) return
      if (ui.store.getState().tab === 'notes') fromNotes.current = true
      else focusNext.current = true
      // Notes and the Overview are not the map, so what is chosen there ends a walkthrough.
      const { tab, view } = ui.store.getState()
      dispatch({ type: 'select', selection: next, ...(isThing(next) && (tab === 'notes' || view === 'overview') ? { alone: true } : {}) })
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
    // A page that Back puts back brings its own tab with it.
    if (trailStore(ui).getState().restoring) return
    if (fromNotes.current) fromNotes.current = false
    // A cleared selection leaves Notes in front: closing it is a step of its own.
    else if (key !== 'board') ui.setTab('details')
  }, [key, ui])

  // A new board starts at the top of the panel. A new view does so itself.
  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 })
  }, [board?.id])

  // A new revision starts either view at the top, where the view says what changed, unless the user is writing in the
  // panel: then the field stays where it is. A change to the user's own items keeps the revision, so it never moves.
  const revision = board?.revision
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || revision === undefined || writingIn(scroller.parentElement)) return
    scroller.scrollTo?.({ top: 0 })
  }, [revision])

  // A change of view made from inside the panel, or by Back, is also said aloud, because the heading it focuses is not a control.
  const [announced, setAnnounced] = useState('')
  useEffect(() => {
    if (!focusNext.current && !trailStore(ui).getState().restoring) return
    focusNext.current = false
    headingRef.current?.focus({ preventScroll: true })
    const text = headingRef.current?.textContent
    setAnnounced(text ? `${KIND_WORD[selection?.type ?? 'board']}, ${text}` : '')
  }, [key, tab, selection?.type, ui])

  const canClose = !reading && selection !== undefined && selection.type !== 'board'
  const close = useMemo(
    () =>
      reading
        ? { label: 'Close notes', go: () => closeNotes(ui, store.getState().selection) }
        : canClose
          ? {
              label: 'Close',
              go: () => {
                endTrail(ui)
                choose({ type: 'board' })
              },
            }
          : undefined,
    [reading, canClose, ui, store, choose],
  )
  const panel = useMemo(() => ({ choose, headingRef, scrollRef, recentNoteId, noteAdded, close }), [choose, recentNoteId, noteAdded, close])
  const failed = () => {
    toast.error('Notes could not load.')
    closeNotes(ui, store.getState().selection)
  }
  useOnDemand(notesScript, reading, failed)
  useOnDemand(sendFootScript, reading, () => undefined)
  // A page that Back returns to arrives from the left.
  const restoring = useStore(trailStore(ui), (s) => s.restoring)
  const content = reading ? <NotesPage /> : <Details />
  const target = composerTarget(board, layer, selection, useStepOfField(!reading && !isThing(selection)))
  return (
    <PanelContext.Provider value={panel}>
      {board && <PanelHead board={board} />}
      <ViewSwap viewKey={reading ? 'notes' : key} depth={restoring ? -1 : reading || key !== 'board' ? 1 : 0} scrollRef={scrollRef}>
        {content}
      </ViewSwap>
      {reading ? (
        <SendFoot />
      ) : (
        target && (
          <Composer
            // One field for the board and the steps on it, so it keeps the focus as a walkthrough ends.
            key={target.type === 'board' || target.type === 'step' ? 'board' : `${target.type}:${target.id}`}
            target={target}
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
  const width = useSidebarWidth()
  const drag = useRef<{ x: number; width: number; main: HTMLElement | null; last: number; cancelled?: boolean; release?: () => void } | undefined>(undefined)
  useEffect(() => () => drag.current?.release?.(), [])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, width, main: event.currentTarget.closest('main'), last: width }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.cancelled) return
    const next = Math.round(Math.min(widestSidebar(window.innerWidth), Math.max(SIDEBAR.min, d.width - (event.clientX - d.x))))
    if (next === d.last) return
    // In hand from the first change of width, so Escape can put the edge back.
    d.release ??= takeInHand(() => {
      d.cancelled = true
      d.last = d.width
      d.main?.style.setProperty('--sidebar-width', `${d.width}px`)
    })
    d.last = next
    // Written straight to the layout while the pointer moves. The store, and storage, take it on release.
    d.main?.style.setProperty('--sidebar-width', `${next}px`)
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = undefined
    d?.release?.()
    // A press that did not move the edge sets nothing, so the width keeps following the window.
    if (d && d.last !== d.width) ui.setSidebarWidth(d.last)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16
    if (event.key === 'ArrowLeft') ui.setSidebarWidth(Math.min(widestSidebar(window.innerWidth), width + step))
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
      aria-valuemax={widestSidebar(window.innerWidth)}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => ui.resetSidebarWidth()}
      onKeyDown={onKeyDown}
    />
  )
}

/**
 * A thing chosen anywhere opens the panel. The board does not, and neither does a choice made quietly: a card or a drawing
 * that is only pressed, which a click opens when it is let go, or a mark just drawn.
 */
function useFollowSelection() {
  const ui = useUiApi()
  const key = useAppStore((s) => selectionKey(s.selection))
  const marks = useAppStore((s) => s.layer?.marks)
  const previous = useRef({ key, marks })
  useEffect(() => {
    const was = previous.current
    previous.current = { key, marks }
    if (was.key === key) return
    // A drawing that has only just come back, by Undo or from another window, was not chosen by the user.
    const back = key.startsWith('mark:') && !was.marks?.some((m) => `mark:${m.id}` === key)
    if (takeQuiet(key) || key === 'board' || back) return
    ui.openByItself()
  }, [key, marks, ui])
}

/** The picture of a panel that is sliding out. There is never more than one. */
let leaving: HTMLElement | undefined

/** What the map is to be told of a panel that closes, said once the panel is off the page. */
let gone: ((still: boolean) => void) | undefined

function dropLeaving() {
  leaving?.remove()
  leaving = undefined
}

/** Whether the docked panel may move: not after a key, not with less motion, and only where the browser can animate. */
const mayMove = (panel: HTMLElement) => typeof panel.animate === 'function' && !lastInputWasKeyboard() && !prefersStillness()

/** Tells the map that the docked panel starts to move, so the view moves with it. */
const say = (main: Element | null, still: boolean, duration: number, slide?: Animation) =>
  main?.dispatchEvent(new CustomEvent<SidebarMove>(SIDEBAR_MOVES, { detail: { still, duration, slide } }))

/** Leaves a picture of the panel where it stood, and slides it out past the right edge. */
function slideOut(panel: HTMLElement) {
  dropLeaving()
  const host = panel.parentElement
  const main = panel.closest('main')
  if (!host || !mayMove(panel)) {
    gone = (still) => say(main, still, 0)
    return
  }
  const ghost = picture(panel)
  // Nothing that looks for the sidebar by its name may find the picture.
  ghost.removeAttribute('aria-label')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  // An inert panel is out of sight by its own rule, so the picture says that it shows.
  Object.assign(ghost.style, {
    position: 'absolute',
    top: '0',
    right: '0',
    bottom: '0',
    width: `${panel.offsetWidth}px`,
    visibility: 'visible',
    pointerEvents: 'none',
  })
  // It may be half-way in: the picture starts from where the panel stands now.
  const from = getComputedStyle(panel).translate
  const scrolled = panel.querySelector('[data-scroll]')?.scrollTop ?? 0
  host.append(ghost)
  const scroller = ghost.querySelector('[data-scroll]')
  if (scroller) scroller.scrollTop = scrolled
  leaving = ghost
  const slide = ghost.animate([{ translate: from }, { translate: '100% 0' }], { duration: DUR.base, easing: EASE_OUT, fill: 'both' })
  gone = (still) => say(main, still, DUR.base, slide)
  slide.onfinish = () => ghost.remove()
  slide.oncancel = () => ghost.remove()
}

/** Inside the docked panel. It goes while the panel is still in the page, which is when a picture of it can be taken. */
function SlidesOut() {
  const ui = useUiApi()
  const store = useAppStoreApi()
  const view = useUi((u) => u.view)
  const marker = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const panel = marker.current?.parentElement
    const boardId = store.getState().board?.id
    return () => {
      // Only a close: the panel also goes when the window turns narrow, with its board, or with a change of page.
      const now = ui.store.getState()
      if (!panel || onMid() || dockedOpen(now) || store.getState().board?.id !== boardId || now.view !== view) return
      slideOut(panel)
    }
  }, [ui, store, view])
  return <span ref={marker} hidden />
}

/** Slides the docked panel in when it is opened, and not when a page, a board or a window width brings it. */
function useSlideIn(open: boolean, mid: boolean) {
  const panel = useRef<HTMLElement>(null)
  const boardId = useAppStore((s) => s.board?.id)
  const view = useUi((u) => u.view)
  const last = useRef({ open, boardId, view })
  const ui = useUiApi()
  const byItself = useUi((u) => u.byItself)
  /** Whether the panel had opened by itself before this change. */
  const stood = useRef(byItself)
  useLayoutEffect(() => {
    // A panel that closed in this change is off the page by now, so the map has its new width. The map hears it here, in the
    // change itself: told any later, it may first be measured, and a fitted view then goes to its end with no glide.
    // The map keeps still for a panel that opened by itself: as it opens, and as it closes, whatever closes it.
    gone?.(stood.current)
    gone = undefined
    const opened = open && !last.current.open && last.current.boardId === boardId && last.current.view === view
    last.current = { open, boardId, view }
    // It may be on its way out: then it turns round from where it is.
    const from = leaving?.isConnected ? getComputedStyle(leaving).translate : '100% 0'
    if (open) dropLeaving()
    const el = panel.current
    if (!opened || mid || !el) return
    const main = el.closest('main')
    const still = ui.store.getState().byItself
    if (!main || !mayMove(el)) {
      say(main, still, 0)
      return
    }
    // The map keeps its width under the panel until the panel has landed (`Shell.module.css`), so no empty strip shows.
    main.dataset.sidebarComing = ''
    const land = () => delete main.dataset.sidebarComing
    const slide = el.animate([{ translate: from }, { translate: 'none' }], { duration: DUR.long, easing: EASE_OUT, fill: 'backwards' })
    slide.onfinish = land
    say(main, still, DUR.long, slide)
    return () => {
      slide.cancel()
      land()
    }
  }, [open, mid, boardId, view, ui])
  // After the effect above, which reads what it was before. Not one of its changes: a slide is not cut short as the panel becomes the user's.
  useLayoutEffect(() => {
    stood.current = byItself
  })
  return panel
}

/** The right sidebar on a wide screen, and a drawer over the map below it. It is the same on the Map and on the Overview. */
export function Sidebar() {
  const open = useUi(dockedOpen)
  const drawer = useUi((u) => u.drawer)
  const instant = useUi((u) => u.drawerInstant)
  const mid = useMid()
  const panel = useSlideIn(open, mid)
  // The trail is kept while the board is, also with the panel shut.
  const store = useAppStoreApi()
  const ui = useUiApi()
  useEffect(() => watchTrail(store, ui), [store, ui])
  // A page that comes back is there at once, folds and all.
  const restoring = useStore(trailStore(ui), (s) => s.restoring) || undefined
  useFollowSelection()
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
        data-restoring={restoring}
        inert={!drawer}
      >
        <ResizeHandle />
        <Body />
      </aside>
    )
  if (!open) return null
  return (
    <aside ref={panel} id="sidebar" className={styles.panel} aria-label="Sidebar" data-testid="inspector" data-restoring={restoring}>
      <ResizeHandle />
      <Body />
      <SlidesOut />
    </aside>
  )
}
