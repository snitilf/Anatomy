import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
} from 'react'
import { clsx } from 'clsx'
import { toast } from 'sonner'
import { CameraSlotContext, createCameraSlot } from '../canvas/cameraContext'
import { CommandsProvider } from '../commands/CommandsProvider'
import type { ShellActions } from '../commands/types'
import { Sidebar } from '../inspector/Sidebar'
import { WalkthroughBar } from '../scenarios/WalkthroughBar'
import { copyPromptAndFiles } from './agentFiles'
import { FIRST_BOARD_PROMPT } from './agentPrompts'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import { leaveDrawer } from './drawerFocus'
import { Dialogs } from './Dialogs'
import { EmptyState } from './EmptyState'
import { lastInputWasKeyboard } from './inputMode'
import { ChunkBoundary } from './ChunkBoundary'
import { commandMenuScript, onDemand, preloadWhenIdle, shortcutsScript, useOnDemand } from './onDemand'
import { Notices } from './Notices'
import { useOverviewPage } from './overviewPage'
import { readFileText } from './openFile'
import { RevisionBanner } from './RevisionBanner'
import styles from './Shell.module.css'
import { useAppDispatch, useAppStore, useAppStoreApi } from './store'
import { useTabTitle } from './tabTitle'
import { TipProvider } from './Tip'
import { TopBar } from './TopBar'
import { createUi, dockedOpen, UiContext, useUi, useUiApi } from './ui'
import { useMid } from './useMid'
import { entryBoard, rememberedView, rememberView, viewFromHash, writeHash } from './view'
import { showView } from './viewActions'
import { useWorkspace } from './workspaceContext'

/**
 * The map view, React Flow, and the whiteboard tools. The start screen needs none of them, so they load when a board opens.
 * It is not a `lazy` component, so that the first card shows as soon as the script is there (see `onDemand`).
 */
const canvasScript = onDemand<object>(() => import('../canvas/Canvas').then((m) => m.Canvas))

/** Stands where the map would be when its script cannot load, for example because the local server stopped. */
function MapFailed() {
  return (
    <p className={styles.mapFailed} role="alert">
      The map could not load.
    </p>
  )
}

/** The map, once its script has loaded. Until then nothing shows in its place, as before. A board opened again tries the script again. */
function MapPane() {
  const [failed, setFailed] = useState(false)
  const ready = useOnDemand(canvasScript, !failed, () => setFailed(true))
  if (failed) return <MapFailed />
  return ready ? <canvasScript.Component /> : null
}

/** The dialog and the text it offers to download load the first time the user opens it. */
const HowToDialog = lazy(() => import('./HowToDialog').then((m) => ({ default: m.HowToDialog })))

/** Elements on the map that can hold keyboard focus. */
const MAP_FOCUS = '.react-flow__node, .react-flow__edge, [data-unit] button, button[data-far-label]'

/**
 * After Escape clears the selection, focus must not fall to the page. It returns to the last map element, or the panel heading.
 * It lives apart so that Shell itself does not render again for every selection.
 */
function RestoreFocus({ pendingRef, restore }: { pendingRef: { current: boolean }; restore: () => void }) {
  const selection = useAppStore((s) => s.selection)
  useEffect(() => {
    if (!pendingRef.current) return
    pendingRef.current = false
    restore()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the selection is the only trigger
  }, [selection])
  return null
}

export function Shell() {
  const [ui] = useState(createUi)
  const [camera] = useState(createCameraSlot)
  return (
    <UiContext.Provider value={ui}>
      <CameraSlotContext.Provider value={camera}>
        <TipProvider>
          <ShellBody />
        </TipProvider>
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
  }, [boardId, ui])
}

function ShellBody() {
  const hasBoard = useAppStore((s) => s.board !== undefined)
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
  const sidebar = useUi((u) => u.sidebar)
  const docked = useUi(dockedOpen)
  const drawer = useUi((u) => u.drawer)
  const mid = useMid()
  const howTo = useUi((u) => u.howToOpen)
  const [howToSeen, setHowToSeen] = useState(false)
  if (howTo && !howToSeen) setHowToSeen(true)
  const menuOpen = useUi((u) => u.menuOpen)
  const [menuSeen, setMenuSeen] = useState(false)
  if (menuOpen && !menuSeen) setMenuSeen(true)
  // The command menu and the search library under it load when the browser is idle, or the first time the user opens the menu.
  const menuReady = useOnDemand(commandMenuScript, menuSeen, () => {
    toast.error('The command menu could not load.')
    uiApi.setMenuOpen(false)
    setMenuSeen(false)
  })
  const shortcuts = useUi((u) => u.shortcutsOpen)
  const [shortcutsSeen, setShortcutsSeen] = useState(false)
  if (shortcuts && !shortcutsSeen) setShortcutsSeen(true)
  const shortcutsReady = useOnDemand(shortcutsScript, shortcutsSeen, () => {
    toast.error('The shortcut sheet could not load.')
    uiApi.setShortcutsOpen(false)
    setShortcutsSeen(false)
  })
  const { openText, writeFolderFile } = useWorkspace()
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const playOrigin = useRef<HTMLElement | null>(null)
  /** Whether the walkthrough was started with a key, which decides whether closing it shows the focus ring. */
  const playedByKey = useRef(false)
  /** The board whose first walkthrough plays once it opens. */
  const pendingPlay = useRef<string | undefined>(undefined)
  // The card or connection that last had focus, so Escape can give focus back to it.
  const lastOnMap = useRef<HTMLElement | null>(null)
  const restoreFocus = useRef(false)
  const wasPlaying = useRef(false)
  const main = useRef<HTMLElement>(null)

  // Once the page is idle, fetch the scripts of the command menu, the pickers, the shortcut sheet, and the Settings menu, so the first Cmd+K, ?, or Settings press shows it in one frame.
  // A script that fails here is tried again, and reported, when the user opens the menu or a picker.
  useEffect(preloadWhenIdle, [])

  // Narrowing the window into the mid range starts the drawer closed, so the map keeps its room. It closes before the first
  // paint and at once, so the drawer that was open at wide never shows or slides out.
  useLayoutEffect(() => {
    if (!mid) return
    leaveDrawer()
    uiApi.store.setState({ drawer: false, drawerInstant: true })
  }, [mid, uiApi])

  // A walkthrough frames its steps in the whole map, so the drawer is out of the way while one starts. It closes in the
  // update that starts the walkthrough, not in an effect after it, so the first frame of the walkthrough already has the
  // whole map and is not framed beside a drawer that then goes.
  const midNow = useRef(mid)
  useLayoutEffect(() => {
    midNow.current = mid
  })
  useEffect(
    () =>
      store.subscribe((state, before) => {
        if (midNow.current && state.walkthrough !== undefined && before.walkthrough === undefined) uiApi.setSidebarOpen(false)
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

  // After the player closes, focus goes back to the Play button, or to the panel heading if that button is gone. The ring
  // shows only to someone who started it with a key: Escape alone does not make a pointer user a keyboard user.
  useEffect(() => {
    if (walkthrough || !wasPlaying.current) return
    wasPlaying.current = false
    const origin = playOrigin.current
    // A Play button in the drawer is out of reach once the drawer has closed. Then the panel heading, or else the map
    // itself and not a card on it: the map pans to a focused card, which would cut the glide back to the whole board.
    const reachable = (el: HTMLElement | null | undefined) => (el?.isConnected && !el.closest('[inert]') ? el : undefined)
    const target =
      reachable(origin) ??
      main.current?.querySelector<HTMLElement>('aside:not([inert]) h2') ??
      reachable(main.current?.querySelector<HTMLElement>('[data-map-focus]')) ??
      sidebarHeading()
    target?.focus({ focusVisible: playedByKey.current, preventScroll: true })
  }, [walkthrough, sidebarHeading])

  async function openFile(file: File | undefined) {
    if (!file) return
    const read = await readFileText(file)
    if (read.ok) openText(file.name, read.text)
    else dispatch({ type: 'openFailed', fileName: file.name, errors: [{ path: '', message: read.message }] })
  }

  function onPicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    void openFile(file)
  }

  const shell = useMemo<ShellActions>(
    () => ({
      openFile: () => input.current?.click(),
      toBoard: () => {
        const selection = store.getState().selection
        if (!selection || selection.type === 'board') return
        restoreFocus.current = true
        dispatch({ type: 'select', selection: { type: 'board' } })
      },
      closeWalkthrough: () => {
        wasPlaying.current = true
        dispatch({ type: 'walkthroughStopped' })
      },
      playWalkthrough: (id, { next = false } = {}) => {
        // The next walkthrough, played from the bar of the last one, gives focus back where the first one started.
        if (!next) {
          const active = document.activeElement
          playOrigin.current = active instanceof HTMLElement && active !== document.body ? active : null
          playedByKey.current = lastInputWasKeyboard()
        }
        // A walkthrough plays on the map, so one started from the sidebar beside the Overview brings the map up.
        showView(uiApi, store.getState().board?.id, 'map')
        dispatch({ type: 'walkthroughStarted', id })
      },
      playFirstWalkthroughOf: (id) => {
        pendingPlay.current = id
        // Nothing on the start screen outlives the board, so Close gives focus to the sidebar heading.
        playOrigin.current = null
        playedByKey.current = lastInputWasKeyboard()
      },
      keepFocus: (target) => requestAnimationFrame(() => focusIfLost(target() ?? null)),
      copyPrompt: () => {
        // The copy runs first, inside the click, where the browser still allows it.
        void copyPromptAndFiles(copyText(FIRST_BOARD_PROMPT), writeFolderFile).then((copied) => {
          if (!copied) toast('Could not copy. Open How to make a board and copy the prompt there.')
        })
      },
    }),
    [dispatch, store, uiApi, writeFolderFile, focusIfLost],
  )

  // Drop a .json file anywhere on the window to open it.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false
    let depth = 0
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDragging(true)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      void openFile(e.dataTransfer?.files[0])
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the window listeners are set once, when the shell mounts
  }, [])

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
  const closeShortcuts = useCallback(() => uiApi.setShortcutsOpen(false), [uiApi])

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
          style={{ '--sidebar-width': `${sidebar.width}px` } as CSSProperties}
          onFocus={onFocus}
          onKeyDown={onKeyDown}
        >
          <div className={styles.panel}>
            <div className={styles.notices} data-notices="">
              <Notices />
              <RevisionBanner />
            </div>
            {hasBoard ? (
              <>
                <div className={styles.canvas} inert={overview}>
                  <ChunkBoundary fallback={<MapFailed />}>
                    <MapPane />
                  </ChunkBoundary>
                  {walkthrough && <WalkthroughBar />}
                </div>
                {/* The page comes before the sidebar, so the tab order follows what the eye sees: the page at the left, then the sidebar. */}
                {overview && (
                  <div className={styles.pageSlot}>
                    {OverviewPage ? (
                      <OverviewPage />
                    ) : (
                      <p className={`${styles.mapFailed} ${styles.pageFailed}`} role="alert">
                        The page could not load.
                      </p>
                    )}
                  </div>
                )}
                <Sidebar />
              </>
            ) : (
              <EmptyState />
            )}
          </div>
        </main>
        <input ref={input} type="file" name="board-file" accept=".json,application/json" hidden onChange={onPicked} aria-label="Board file" />
        <RestoreFocus
          pendingRef={restoreFocus}
          restore={() => {
            // Focus on a card or connection would let the next Escape select it again, so it moves to the map itself.
            const active = document.activeElement
            if (active?.closest('.react-flow__node, .react-flow__edge'))
              main.current?.querySelector<HTMLElement>('[data-map-focus]')?.focus({ preventScroll: true })
            else focusIfLost(lastOnMap.current)
          }}
        />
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
        {dragging && (
          <div className={styles.drop} aria-hidden="true">
            <p>Drop to open</p>
          </div>
        )}
      </div>
    </CommandsProvider>
  )
}
