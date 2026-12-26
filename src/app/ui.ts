import { createContext, useContext, useSyncExternalStore } from 'react'
import { useStore, type StoreApi } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { Note } from '../layer/model'
import type { Tool } from '../whiteboard/tools'
import { loadedBoardCode } from './boardCode'
import { onMid, useMid } from './useMid'
import { entryBoard, viewFromHash, type View } from './view'
import { showView } from './viewActions'

/** The views of the Overview, in the order of its list. */
export type OverviewView = 'goal' | 'scope' | 'walks' | 'open' | 'refs'

/**
 * The state of the screen around the board: the sidebar, the open menus and dialogs.
 * None of it is undoable and none of it belongs to the board. Width and collapse are kept per browser.
 */
export interface UiState {
  /** `width` is the width the user set. Without one, the sidebar follows the window (`defaultSidebarWidth`). */
  sidebar: { open: boolean; width?: number | undefined }
  /** The docked sidebar on the Overview. It is closed each time the page comes to the front and is never kept; `sidebar` is the Map's own choice. */
  overviewSidebar: boolean
  /** The sidebar drawer at mid width. It starts closed on every board and is never kept; `sidebar.open` is for the docked sidebar. */
  drawer: boolean
  /** The user opened the drawer with its toggle, so it stays until they close it. One that opened by itself goes with what it opened for. */
  drawerByUser: boolean
  /** The panel of the map shows only because a click or a drawing opened it, so it can close by itself. Never kept: `sidebar.open` stays as the user left it. */
  byItself: boolean
  /** Counts the times the panel was asked to open by itself, also while it shows, so the map then uncovers the chosen thing. */
  asked: number
  /** The window or the view took the drawer away, so it went without animation. A key's motion is stopped by tokens.css. */
  drawerInstant: boolean
  /** Which sidebar groups the user opened or closed, by group name. A group that is not here follows its default. */
  groups: Record<string, boolean>
  /** The groups that opened because of something in them, such as a new note. Not kept, and a choice of the user on the group ends it. */
  shown: Record<string, true>
  /** The map or the Overview page. The URL hash is its source; `useViewSync` keeps the two together. */
  view: View
  /** The view of the Overview in front. The first one until the user picks, and again when another board opens. */
  overviewView: OverviewView
  /** A part or a connection that the Open items or the References view brings into view once, then forgets. */
  overviewAbout?: string | undefined
  /** How far down the Overview the reader is. The page writes it as it scrolls, and opens there again. */
  overviewScroll: number
  /** Counts the times a place of the Overview was asked for, so a page that shows already goes there. */
  overviewAsked: number
  tab: 'details' | 'notes'
  menuOpen: boolean
  /** The shortcut of Send asked for the page of the notes, which puts the focus on Send once it is there. */
  sendAsked: boolean
  howToOpen: boolean
  /** The keyboard shortcut sheet. */
  shortcutsOpen: boolean
  /** Set when a command asks for the note composer. */
  composer: number
  /** The kind a reply starts as, as a follow-up to a question is a question, or the draft the field takes. */
  composerDraft?: { kind?: Note['kind']; key?: string } | undefined
  /** The whiteboard tool in use. */
  tool: Tool
  /** Space is held: the map pans from anywhere, whatever the tool. The hand shows after a moment, or with a drag. */
  spaceHand: false | 'waits' | 'shown'
  /** How many parts of the walkthrough step are off the screen, and how to bring them into view. The map sets it. */
  offScreen?: { count: number; show(): void } | undefined
}

/** `width` is the old default, which an older version stored even when the user never set a width: it reads as not set. */
export const SIDEBAR = { width: 320, min: 280, max: 720 } as const
const KEY = 'anatomy:sidebar'

const clampWidth = (w: number) => Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, w)))

/** The width of the sidebar that follows the window: 30.5 percent of it, from 384 to 640. */
export const defaultSidebarWidth = (windowWidth: number) => Math.round(Math.min(640, Math.max(384, windowWidth * 0.305)))

/** Below this width the sidebar is a drawer over the map, and it keeps the old width of 320 until the user sets one. */
const DRAWER_BELOW = 1100
export const followedSidebarWidth = (windowWidth: number) => (windowWidth < DRAWER_BELOW ? SIDEBAR.width : defaultSidebarWidth(windowWidth))

/** The widest the sidebar gets in a window: the map keeps 440px, the least room for its rail and a pill side by side (see Shell.module.css). */
export const widestSidebar = (windowWidth: number) => Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, windowWidth - 440))

function subscribeWindowWidth(listener: () => void) {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

/** The width of the sidebar on the screen: the user's, or the one that follows the window. A window with no room for it shows less and keeps the choice. */
export function useSidebarWidth(): number {
  const set = useUi((u) => u.sidebar.width)
  return useSyncExternalStore(subscribeWindowWidth, () => Math.min(set ?? followedSidebarWidth(window.innerWidth), widestSidebar(window.innerWidth)))
}

function readSidebar(): UiState['sidebar'] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown
    if (raw && typeof raw === 'object') {
      const { open, width } = raw as { open?: unknown; width?: unknown }
      const set = typeof width === 'number' && Number.isFinite(width) && width !== SIDEBAR.width
      return { open: open !== false, ...(set ? { width: clampWidth(width) } : {}) }
    }
  } catch {
    // Unreadable or blocked storage: the defaults.
  }
  return { open: true }
}

function readGroups(): Record<string, boolean> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown
    const groups: Record<string, boolean> = {}
    if (raw && typeof raw === 'object' && 'groups' in raw && typeof raw.groups === 'object' && raw.groups !== null) {
      for (const [name, open] of Object.entries(raw.groups)) if (typeof open === 'boolean') groups[name] = open
    }
    return groups
  } catch {
    return {}
  }
}

function writeSidebar(sidebar: UiState['sidebar'], groups: UiState['groups']) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...sidebar, groups }))
  } catch {
    // Without storage the sidebar starts at its default next time.
  }
}

/** Whether the docked sidebar is open on the view in front. The Map keeps the stored choice, and the Overview has its own. */
export const dockedOpen = (u: UiState) => (u.view === 'overview' ? u.overviewSidebar : u.sidebar.open || u.byItself)

/** Whether the sidebar is on the screen: the drawer below the wide layout, the docked sidebar otherwise. */
export const sidebarShown = (u: UiState, mid: boolean) => (mid ? u.drawer : dockedOpen(u))

export function useSidebarShown(): boolean {
  const mid = useMid()
  return useUi((u) => sidebarShown(u, mid))
}

/** Whether a field of the panel holds words that are not saved, which keeps a panel that opened by itself. */
export const unsavedWords = () => document.querySelector('#sidebar [data-draft-field="words"]') !== null

export interface UiApi {
  store: StoreApi<UiState>
  /** The user's own opening or closing: a panel that opened by itself is theirs from then on. */
  setSidebarOpen(open: boolean): void
  toggleSidebar(): void
  /** Shows the panel of the map for something the user clicked or drew. It saves nothing, and leaves a panel of the user as it is. */
  openByItself(): void
  /** Closes a panel that opened by itself, unless it holds words that are not saved. */
  closeByItself(): void
  setSidebarWidth(width: number): void
  /** Back to the width that follows the window, and the stored width is forgotten. */
  resetSidebarWidth(): void
  setGroup(name: string, open: boolean): void
  /** Opens a group for something in it. What the user chose for the group stays as it is stored. */
  showGroup(name: string): void
  setTab(tab: UiState['tab']): void
  /** Only the state. The address is written by the shell. */
  setViewState(view: View): void
  /**
   * Shows a view of the Overview, and the Overview itself when it is not in front. The view starts at its top, or at `scroll`,
   * such as the place the reader left. `about` is a part or connection that the view scrolls to.
   */
  showOverview(view: OverviewView, about?: string, scroll?: number): void
  /** The first view of the Overview, for a board that was just opened. */
  resetOverview(): void
  /** The `about` of the view was used. */
  takeAbout(): string | undefined
  setMenuOpen(open: boolean): void
  /** Shows the page of the notes in the panel, with the focus on Send. */
  askSend(): void
  takeSendAsked(): void
  setHowToOpen(open: boolean): void
  setShortcutsOpen(open: boolean): void
  /** Opens the note composer. A reply sets the kind it starts as, unless the user has words in it already. */
  askComposer(draft?: { kind?: Note['kind']; key?: string }): void
  setTool(tool: Tool): void
  setSpaceHand(hand: UiState['spaceHand']): void
  setOffScreen(offScreen: UiState['offScreen']): void
}

export function createUi(): UiApi {
  const store = createStore<UiState>(() => ({
    sidebar: typeof window === 'undefined' ? { open: true } : readSidebar(),
    overviewSidebar: false,
    drawer: false,
    drawerByUser: false,
    byItself: false,
    asked: 0,
    drawerInstant: false,
    groups: typeof window === 'undefined' ? {} : readGroups(),
    shown: {},
    view: typeof window === 'undefined' ? 'map' : viewFromHash(window.location.hash),
    overviewView: 'goal',
    overviewScroll: 0,
    overviewAsked: 0,
    tab: 'details',
    menuOpen: false,
    sendAsked: false,
    howToOpen: false,
    shortcutsOpen: false,
    composer: 0,
    tool: 'select',
    spaceHand: false,
  }))
  const setSidebar = (sidebar: UiState['sidebar'], byItself = store.getState().byItself) => {
    store.setState({ sidebar, byItself })
    writeSidebar(sidebar, store.getState().groups)
  }
  // Who opened the drawer is settled as it opens. Asking for one that is open already changes nothing about that.
  const setDrawer = (drawer: boolean, byUser = false) => {
    const opens = drawer && !store.getState().drawer
    if (opens && !byUser) loadedBoardCode()?.boardFocus.forgetOpener()
    store.setState({ drawer, drawerInstant: false, byItself: false, ...(opens ? { drawerByUser: byUser } : {}) })
  }
  /** The width of the edge was set by hand, which makes a panel that opened by itself the user's. */
  const setWidth = (width: number | undefined) => {
    const { sidebar, byItself } = store.getState()
    const mid = onMid()
    if (byItself && mid) store.setState({ drawerByUser: true })
    setSidebar({ open: sidebar.open || (byItself && !mid), ...(width === undefined ? {} : { width }) }, false)
  }
  const api: UiApi = {
    store,
    setSidebarOpen: (open) => {
      if (onMid()) {
        // A drawer that opened by itself and is taken by the user is one they opened: Space leaves it.
        if (open && store.getState().byItself) store.setState({ drawerByUser: true })
        return setDrawer(open)
      }
      // On the Overview the sidebar has its own state, so opening it there never changes what the Map keeps.
      if (store.getState().view === 'overview') return store.setState({ overviewSidebar: open })
      setSidebar({ ...store.getState().sidebar, open }, false)
    },
    toggleSidebar: () => {
      if (onMid()) return setDrawer(!store.getState().drawer, true)
      if (store.getState().view === 'overview') return store.setState({ overviewSidebar: !store.getState().overviewSidebar })
      const state = store.getState()
      setSidebar({ ...state.sidebar, open: !dockedOpen(state) }, false)
    },
    openByItself: () => {
      const state = store.getState()
      if (state.view !== 'map') return
      const mid = onMid()
      const asked = state.asked + 1
      if (sidebarShown(state, mid)) return store.setState({ asked })
      if (mid) loadedBoardCode()?.boardFocus.forgetOpener()
      store.setState({ asked, byItself: true, tab: 'details', ...(mid ? { drawer: true, drawerByUser: false, drawerInstant: false } : {}) })
    },
    closeByItself: () => {
      if (!store.getState().byItself || unsavedWords()) return
      store.setState({ byItself: false, ...(onMid() ? { drawer: false, drawerInstant: false } : {}) })
    },
    setSidebarWidth: (width) => setWidth(clampWidth(width)),
    resetSidebarWidth: () => setWidth(undefined),
    setGroup: (name, open) => {
      store.setState((s) => {
        const { [name]: _chosen, ...shown } = s.shown
        return { groups: { ...s.groups, [name]: open }, shown }
      })
      writeSidebar(store.getState().sidebar, store.getState().groups)
    },
    showGroup: (name) => store.setState((s) => ({ shown: { ...s.shown, [name]: true } })),
    setTab: (tab) => store.setState({ tab }),
    setViewState: (view) => {
      if (store.getState().view === view) return
      // The Overview starts with the sidebar closed, docked or drawer. The Map gets its own stored choice back.
      // Docked, a panel that opened by itself stays with the Map, so the Map comes back as it was left.
      store.setState(
        view === 'overview' ? { view, overviewSidebar: false, drawer: false, drawerInstant: true, ...(onMid() ? { byItself: false } : {}) } : { view },
      )
    },
    showOverview: (overviewView, about, scroll = 0) => {
      store.setState((s) => ({ overviewView, overviewAbout: about, overviewScroll: scroll, overviewAsked: s.overviewAsked + 1 }))
      showView(api, entryBoard(window.history.state), 'overview')
    },
    resetOverview: () =>
      store.setState((s) => ({ byItself: false, overviewView: 'goal', overviewAbout: undefined, overviewScroll: 0, overviewAsked: s.overviewAsked + 1 })),
    takeAbout: () => {
      const about = store.getState().overviewAbout
      if (about !== undefined) store.setState({ overviewAbout: undefined })
      return about
    },
    setMenuOpen: (menuOpen) => store.setState({ menuOpen }),
    askSend: () => {
      store.setState({ tab: 'notes', sendAsked: true })
      api.setSidebarOpen(true)
    },
    takeSendAsked: () => store.setState({ sendAsked: false }),
    setHowToOpen: (howToOpen) => store.setState({ howToOpen }),
    setShortcutsOpen: (shortcutsOpen) => store.setState({ shortcutsOpen }),
    askComposer: (draft) => store.setState((s) => ({ composer: s.composer + 1, composerDraft: draft })),
    setTool: (tool) => store.setState({ tool }),
    setSpaceHand: (spaceHand) => store.setState({ spaceHand }),
    setOffScreen: (offScreen) => store.setState({ offScreen }),
  }
  return api
}

export const UiContext = createContext<UiApi | undefined>(undefined)

export function useUiApi(): UiApi {
  const ui = useContext(UiContext)
  if (!ui) throw new Error('The UI store is missing. Wrap the tree in UiContext.')
  return ui
}

export function useUi<T>(selector: (state: UiState) => T): T {
  return useStore(useUiApi().store, selector)
}
