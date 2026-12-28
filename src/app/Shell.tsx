import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
} from 'react'
import { clsx } from 'clsx'
import { toast } from './toast'
import { CameraSlotContext, createCameraSlot } from '../canvas/cameraContext'
import { CommandsProvider } from '../commands/CommandsProvider'
import type { ShellActions } from '../commands/types'
import { copyPromptAndFiles } from './agentFiles'
import { FIRST_BOARD_PROMPT } from './agentPrompts'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import { Dialogs } from './Dialogs'
import { EmptyState } from './EmptyState'
import { ringsShow } from './inputMode'
import { LazyToaster } from './LazyToaster'
import { ChunkBoundary } from './ChunkBoundary'
import { boardCode, loadedBoardCode } from './boardCode'
import { canvasScript, commandMenuScript, shortcutsScript, useOnDemand, type OnDemand } from './onDemand'
import { Notices } from './Notices'
import { lazyOrNothing } from './orNothing'
import { useOverviewPage } from './overviewPage'
import styles from './Shell.module.css'
import { playingOf } from './state'
import { useAppDispatch, useAppStore, useAppStoreApi } from './store'
import { useTabTitle } from './tabTitle'
import { TipProvider } from './Tip'
import { TopBar } from './TopBar'
import { createUi, dockedOpen, UiContext, unsavedWords, useSidebarWidth, useUi, useUiApi } from './ui'
import { useMid } from './useMid'
import { entryBoard, rememberedView, rememberView, viewFromHash, writeHash } from './view'
import { showView } from './viewActions'
import { useWorkspace } from './workspaceContext'

/** Stands where the map or the page would be when its script cannot load, for example because the local server stopped. */
function Failed({ what = 'map', className }: { what?: 'map' | 'page'; className?: string | undefined }) {
  return (
    <p className={clsx(styles.mapFailed, className)} role="alert">
      {`The ${what} could not load.`}
    </p>
  )
}

/** The map, once its script has loaded. Until then nothing shows in its place, as before. A board opened again tries the script again. */
function MapPane() {
  const [failed, setFailed] = useState(false)
  const ready = useOnDemand(canvasScript, !failed, () => setFailed(true))
  if (failed) return <Failed />
  return ready ? <canvasScript.Component /> : null
}

/** A tooltip the page does without: when its script cannot load, nothing shows and the app stands. */
const CutTip = lazyOrNothing(() => import('./CutTip').then((m) => m.default))
/** The dialog and the text it offers to download load the first time the user opens it. */
const HowToDialog = lazy(() => import('./HowToDialog').then((m) => ({ default: m.HowToDialog })))

/** Elements on the map that can hold keyboard focus. */
const MAP_FOCUS = '.react-flow__node, .react-flow__edge, [data-group-name], [data-unit] button, button[data-far-label]'

export function Shell() {
  const [ui] = useState(createUi)
  const [camera] = useState(createCameraSlot)
  return (
    <UiContext.Provider value={ui}>
      <CameraSlotContext.Provider value={camera}>
        <TipProvider>
          <ShellBody />
        </TipProvider>
        <Suspense>
          <CutTip />
        </Suspense>
      </CameraSlotContext.Provider>
    </UiContext.Provider>
  )
}

/**
 * Keeps the view and the address together. Back and forward change the view. A board opens on the view last used on it,
 * or on the map the first time.
 */
function useViewSync(boardId: string | undefined) {
  const ui = useUiApi()
  const store = useAppStoreApi()
  useEffect(() => {
    const onPop = () => {
      const id = store.getState().board?.id
      const from = entryBoard(window.history.state)
      // An entry made for another board says nothing about this one. The address goes back to the view in front.
      if (id && from !== undefined && from !== id) {
        writeHash(ui.store.getState().view, false, id)
        return
      }
      const view = viewFromHash(window.location.hash)
      ui.setViewState(view)
      if (id) rememberView(id, view)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [ui, store])
  useEffect(() => {
    if (!boardId) return
    const view = rememberedView(boardId)
    writeHash(view, false, boardId)
    ui.setViewState(view)
    ui.resetOverview()
  }, [boardId, ui])
}

/** Whether something was open at least once, so what it needs is loaded then and stays. */
function useSeen(open: boolean) {
  const [seen, setSeen] = useState(false)
  if (open && !seen) setSeen(true)
  return [seen, setSeen] as const
}

/** Whether the script of a popup can render. It loads when the browser is idle, or the first time the user opens the popup. */
function useOnceOpen<T extends object>(script: OnDemand<T>, open: boolean, name: string, close: () => void): boolean {
  const [seen, setSeen] = useSeen(open)
  return useOnDemand(script, seen, () => {
    toast.error(`The ${name} could not load.`)
    close()
    setSeen(false)
  })
}

function ShellBody() {
  const hasBoard = useAppStore((s) => s.board !== undefined)
  // A board is never in the state before the board code has loaded.
  const code = hasBoard ? boardCode() : undefined
  const boardId = useAppStore((s) => s.board?.id)
  const wantsOverview = useUi((u) => u.view) === 'overview' && hasBoard
  // The Overview page loads on its own script. Until it can render, the map stays in front, so a switch never shows an
  // empty panel between the two.
  const { page: OverviewPage, failed: overviewFailed } = useOverviewPage(wantsOverview)
  const overview = wantsOverview && (OverviewPage !== undefined || overviewFailed)
  useViewSync(boardId)
  useTabTitle()
  const store = useAppStoreApi()
  const walkthrough = useAppStore((s) => s.walkthrough !== undefined)
  const dispatch = useAppDispatch()
  const uiApi = useUiApi()
  const sidebarWidth = useSidebarWidth()
  const docked = useUi(dockedOpen)
  const drawer = useUi((u) => u.drawer)
  const mid = useMid()
  const howTo = useUi((u) => u.howToOpen)
  const [howToSeen, setHowToSeen] = useSeen(howTo)
  const menuReady = useOnceOpen(
    commandMenuScript,
    useUi((u) => u.menuOpen),
    'command menu',
    () => uiApi.setMenuOpen(false),
  )
  const shortcuts = useUi((u) => u.shortcutsOpen)
  const closeShortcuts = useCallback(() => uiApi.setShortcutsOpen(false), [uiApi])
  const shortcutsReady = useOnceOpen(shortcutsScript, shortcuts, 'shortcut sheet', closeShortcuts)
  const { writeFolderFile } = useWorkspace()
  const playOrigin = useRef<HTMLElement | null>(null)
  /** The board whose first walkthrough plays once it opens. */
  const pendingPlay = useRef<string | undefined>(undefined)
  // The card or connection that last had focus, so Tab can go back to it.
  const lastOnMap = useRef<HTMLElement | null>(null)
  const wasPlaying = useRef(false)
  const main = useRef<HTMLElement>(null)

  // Narrowing the window into the mid range starts the drawer closed, so the map keeps its room, and so does every board that
  // opens there. It closes before the first paint and at once, so a drawer that was open never shows or slides out.
  useLayoutEffect(() => {
    if (!mid) return
    loadedBoardCode()?.boardFocus.leaveDrawer()
    uiApi.store.setState({ drawer: false, drawerInstant: true, byItself: false })
  }, [mid, boardId, uiApi])

  // A walkthrough frames its steps in the whole map, so the drawer is out of the way when one starts or goes on. One that only
  // comes back, once the thing chosen over it is put away, leaves a drawer with words that are not saved. It closes in the
  // update that brings the step, not in an effect after it, so the first frame of the walkthrough already has the
  // whole map and is not framed beside a drawer that then goes.
  const midNow = useRef(mid)
  useLayoutEffect(() => {
    midNow.current = mid
  })
  useEffect(
    () =>
      store.subscribe((state, before) => {
        if (!midNow.current || !playingOf(state) || playingOf(before)) return
        // Read before React draws the change, while the fields are still those of the thing.
        if (state.walkthrough === before.walkthrough && unsavedWords()) return
        uiApi.setSidebarOpen(false)
      }),
    [store, uiApi],
  )

  // Where focus can land on the map: the last place it was, else the selected card, else the first card. In the far view, a group button.
  const onMap = useCallback(() => {
    const last = lastOnMap.current
    if (last?.isConnected && last.tabIndex >= 0 && !last.closest('[inert]')) return last
    const here = [...(main.current?.querySelectorAll<HTMLElement>('.react-flow__node-card, [data-unit] button, button[data-far-label]') ?? [])].filter(
      (el) => el.tabIndex >= 0,
    )
    return here.find((el) => el.classList.contains('selected')) ?? here[0] ?? null
  }, [])
  // Where focus goes when the place it was in has gone: the panel heading, or the map when the drawer is closed and out of reach.
  const sidebarHeading = useCallback(() => main.current?.querySelector<HTMLElement>('aside:not([inert]) h2') ?? onMap(), [onMap])
  const focusIfLost = useCallback(
    (target: HTMLElement | null) => {
      const active = document.activeElement
      if (active && active !== document.body) return
      if (target?.isConnected) target.focus()
      else sidebarHeading()?.focus()
    },
    [sidebarHeading],
  )

  // Focus that sat in the start screen is lost when a board replaces it. It goes to the panel heading.
  const usedStart = useRef(false)
  useEffect(() => {
    if (!hasBoard || !usedStart.current) return
    usedStart.current = false
    const timer = window.setTimeout(() => focusIfLost(null), 50)
    return () => window.clearTimeout(timer)
  }, [hasBoard, focusIfLost])

  // A board asked to play its first walkthrough when it opens, from the start screen, plays it now on the map. Any other
  // board opening drops the wish.
  useEffect(() => {
    if (boardId === undefined) return
    const wanted = pendingPlay.current
    pendingPlay.current = undefined
    if (wanted !== boardId) return
    const first = store.getState().board?.scenarios[0]
    if (!first) return
    showView(uiApi, boardId, 'map')
    dispatch({ type: 'walkthroughStarted', id: first.id })
  }, [boardId, store, uiApi, dispatch])

  // Another view takes the place of what had the focus. It goes to the page or the map that came to the front.
  const place = useUi((u) => `${u.view} ${u.overviewView}`)
  const placeBefore = useRef(place)
  useEffect(() => {
    if (placeBefore.current === place) return
    placeBefore.current = place
    const active = document.activeElement
    if (hasBoard && (!active || active === document.body || active.closest('[inert]'))) boardCode().boardFocus.focusInstead()
  }, [place, hasBoard])

  // After the player closes, focus goes back to the Play button, or to the map if that button is gone.
  useEffect(() => {
    if (walkthrough || !wasPlaying.current) return
    wasPlaying.current = false
    const origin = playOrigin.current
    // A Play button in the drawer is out of reach once the drawer has closed. Then the map itself and not a card on it:
    // the map pans to a focused card, which would cut the glide back to the whole board.
    // Another row of the list may be open since, with a Play button of its own in the same place.
    const starts = origin?.closest('[data-play]') ? document.querySelectorAll<HTMLElement>('[data-play] > button') : []
    const target = [origin, ...starts].find((el) => el?.isConnected && !el.closest('[inert]')) ?? boardCode().boardFocus.mapItself() ?? sidebarHeading()
    target?.focus({ focusVisible: ringsShow(), preventScroll: true })
  }, [walkthrough, sidebarHeading])

  const shell = useMemo<ShellActions>(
    () => ({
      toBoard: () => boardCode().clearSelection(dispatch, uiApi),
      closeWalkthrough: () => {
        wasPlaying.current = true
        dispatch({ type: 'walkthroughStopped' })
        boardCode().endTrail(uiApi)
      },
      playWalkthrough: (id, { next = false, stay = false } = {}) => {
        // The next walkthrough, played from the bar of the last one, gives focus back to the list where the first one started.
        if (!next) {
          const active = document.activeElement
          playOrigin.current = active instanceof HTMLElement && active !== document.body ? active : null
        }
        // A walkthrough plays on the map, so one started from the sidebar beside the Overview brings the map up.
        showView(uiApi, store.getState().board?.id, 'map')
        dispatch({ type: 'walkthroughStarted', id })
        if (!stay) uiApi.setTab('details')
      },
      playFirstWalkthroughOf: (id) => {
        pendingPlay.current = id
        // Nothing on the start screen outlives the board, so Close gives focus to the map.
        playOrigin.current = null
      },
      keepFocus: (target) => requestAnimationFrame(() => focusIfLost(target() ?? null)),
      // The copy runs first, inside the click, where the browser still allows it.
      copyPrompt: () =>
        copyPromptAndFiles(copyText(FIRST_BOARD_PROMPT), writeFolderFile).then((copied) => {
          if (!copied) toast.error('Could not copy. Copy it under How to make a board.')
          return copied
        }),
    }),
    [dispatch, store, uiApi, writeFolderFile, focusIfLost],
  )

  function onFocus(event: FocusEvent<HTMLElement>) {
    if (!hasBoard) usedStart.current = true
    const el = (event.target as HTMLElement).closest<HTMLElement>(MAP_FOCUS)
    if (el) lastOnMap.current = el
  }

  // Tab from the map itself, where Escape left the focus, goes back to the card or connection it came from, not to the first one.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab' || event.shiftKey || !(event.target instanceof HTMLElement) || !event.target.hasAttribute('data-map-focus')) return
    const back = onMap()
    if (!back || !event.target.contains(back)) return
    event.preventDefault()
    back.focus()
  }

  const closeHowTo = useCallback(() => uiApi.setHowToOpen(false), [uiApi])

  return (
    <CommandsProvider shell={shell}>
      <div className={styles.shell}>
        {hasBoard && !overview && (
          <button type="button" className={clsx(buttons.button, buttons.primary, buttons.small, styles.skip)} onClick={() => onMap()?.focus()}>
            Skip to map
          </button>
        )}
        <TopBar />
        <main
          ref={main}
          className={styles.main}
          data-empty={hasBoard ? undefined : ''}
          data-sidebar={hasBoard && !mid && docked ? '' : undefined}
          data-drawer-open={hasBoard && mid && drawer ? '' : undefined}
          data-playing={walkthrough ? '' : undefined}
          data-view={hasBoard ? (overview ? 'overview' : 'map') : undefined}
          style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
          onFocus={onFocus}
          onKeyDown={onKeyDown}
        >
          <div className={styles.panel}>
            <div className={styles.notices} data-notices="">
              <Notices problems={hasBoard} />
              {code && <code.RevisionBanner />}
            </div>
            {hasBoard ? (
              <>
                <div className={styles.canvas} inert={overview}>
                  <ChunkBoundary fallback={<Failed />}>
                    <MapPane />
                  </ChunkBoundary>
                  {code && walkthrough && <code.WalkthroughBar />}
                </div>
                {/* The page comes before the sidebar, so the tab order follows what the eye sees: the page at the left, then the sidebar. */}
                {overview && <div className={styles.pageSlot}>{OverviewPage ? <OverviewPage /> : <Failed what="page" className={styles.pageFailed} />}</div>}
                {code && <code.Sidebar />}
              </>
            ) : (
              <EmptyState />
            )}
          </div>
          {/* Inside the page, so the messages see how much of it the panel takes. */}
          <LazyToaster />
        </main>
        <Dialogs />
        {howToSeen && (
          <ChunkBoundary
            fallback={null}
            onError={() => {
              toast.error('The dialog could not load.')
              closeHowTo()
              setHowToSeen(false)
            }}
          >
            <Suspense fallback={null}>
              <HowToDialog open={howTo} onClose={closeHowTo} />
            </Suspense>
          </ChunkBoundary>
        )}
        {shortcutsReady && <shortcutsScript.Component open={shortcuts} onClose={closeShortcuts} />}
        {menuReady && <commandMenuScript.Component />}
      </div>
    </CommandsProvider>
  )
}
