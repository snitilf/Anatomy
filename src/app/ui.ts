import { createContext, useContext } from 'react'
import { useStore, type StoreApi } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { Note } from '../layer/model'
import type { Editing, Tool } from '../whiteboard/tools'
import { lastInputWasKeyboard } from './inputMode'
import { onMid, useMid } from './useMid'
import { viewFromHash, type View } from './view'

/**
 * The state of the screen around the board: the sidebar, the open menus and dialogs.
 * None of it is undoable and none of it belongs to the board. Width and collapse are kept per browser.
 */
export interface UiState {
  sidebar: { open: boolean; width: number }
  /** The docked sidebar on the Overview. It is closed each time the page comes to the front and is never kept; `sidebar` is the Map's own choice. */
  overviewSidebar: boolean
  /** The sidebar drawer at mid width. It starts closed on every board and is never kept; `sidebar.open` is for the docked sidebar. */
  drawer: boolean
  /** The drawer was last moved with a key, so it moves without animation. */
  drawerInstant: boolean
  /** Which sidebar groups the user opened or closed, by group name. A group that is not here follows its default. */
  groups: Record<string, boolean>
  /** The map or the Overview page. The URL hash is its source; `useViewSync` keeps the two together. */
  view: View
  tab: 'details' | 'review'
  menuOpen: boolean
  /** The Send to agent popover. */
  sendOpen: boolean
  howToOpen: boolean
  /** The keyboard shortcut sheet. */
  shortcutsOpen: boolean
  /**
   * The lesson dialog that is open. It is held here, not in the row that opened it, so it survives the sidebar turning into a drawer.
   * `opener` names the row to give focus back to when it closes: the id of the part the lesson belongs to.
   */
  lesson?: { id: string; opener: string } | undefined
  lineKeyOpen: boolean
  /** Set when a command asks the part view for its link picker. Counts up so the same request twice still opens it. */
  linkPicker: number
  /** Set when a command asks for the note composer. */
  composer: number
  /** The kind a reply starts as: a follow-up to a question is a question. */
  composerDraft?: { kind: Note['kind'] } | undefined
  /** The whiteboard tool in use. */
  tool: Tool
  /** Space is held: the map pans from anywhere, whatever the tool. */
  spaceHand: boolean
  /** Text being typed on the map. */
  editing?: Editing | undefined
}

export const SIDEBAR = { width: 320, min: 280, max: 520 } as const
const KEY = 'anatomy:sidebar'

const clampWidth = (w: number) => Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, w)))

function readSidebar(): UiState['sidebar'] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown
    if (raw && typeof raw === 'object') {
      const { open, width } = raw as { open?: unknown; width?: unknown }
      return { open: open !== false, width: typeof width === 'number' && Number.isFinite(width) ? clampWidth(width) : SIDEBAR.width }
    }
  } catch {
    // Unreadable or blocked storage: the defaults.
  }
  return { open: true, width: SIDEBAR.width }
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
export const dockedOpen = (u: UiState) => (u.view === 'overview' ? u.overviewSidebar : u.sidebar.open)

/** Whether the sidebar is on the screen: the drawer below the wide layout, the docked sidebar otherwise. */
export const sidebarShown = (u: UiState, mid: boolean) => (mid ? u.drawer : dockedOpen(u))

export function useSidebarShown(): boolean {
  const mid = useMid()
  return useUi((u) => sidebarShown(u, mid))
}

export interface UiApi {
  store: StoreApi<UiState>
  setSidebarOpen(open: boolean): void
  toggleSidebar(): void
  setSidebarWidth(width: number, persist?: boolean): void
  setGroup(name: string, open: boolean): void
  setTab(tab: UiState['tab']): void
  /** Only the state. The address is written by the shell. */
  setViewState(view: View): void
  setMenuOpen(open: boolean): void
  setSendOpen(open: boolean): void
  setHowToOpen(open: boolean): void
  setShortcutsOpen(open: boolean): void
  openLesson(id: string, opener: string): void
  closeLesson(): void
  setLineKeyOpen(open: boolean): void
  askLinkPicker(): void
  /** Opens the note composer. A reply sets the kind it starts as, unless the user has words in it already. */
  askComposer(draft?: { kind: Note['kind'] }): void
  setTool(tool: Tool): void
  setSpaceHand(held: boolean): void
  setEditing(editing: Editing | undefined): void
}

export function createUi(): UiApi {
  const store = createStore<UiState>(() => ({
    sidebar: typeof window === 'undefined' ? { open: true, width: SIDEBAR.width } : readSidebar(),
    overviewSidebar: false,
    drawer: false,
    drawerInstant: false,
    groups: typeof window === 'undefined' ? {} : readGroups(),
    view: typeof window === 'undefined' ? 'map' : viewFromHash(window.location.hash),
    tab: 'details',
    menuOpen: false,
    sendOpen: false,
    howToOpen: false,
    shortcutsOpen: false,
    lineKeyOpen: false,
    linkPicker: 0,
    composer: 0,
    tool: 'select',
    spaceHand: false,
  }))
  const setSidebar = (sidebar: UiState['sidebar'], persist = true) => {
    store.setState({ sidebar })
    if (persist) writeSidebar(sidebar, store.getState().groups)
  }
  const setDrawer = (drawer: boolean) => store.setState({ drawer, drawerInstant: lastInputWasKeyboard() })
  return {
    store,
    setSidebarOpen: (open) => {
      if (onMid()) return setDrawer(open)
      // On the Overview the sidebar has its own state, so opening it there never changes what the Map keeps.
      if (store.getState().view === 'overview') return store.setState({ overviewSidebar: open })
      setSidebar({ ...store.getState().sidebar, open })
    },
    toggleSidebar: () => {
      if (onMid()) return setDrawer(!store.getState().drawer)
      if (store.getState().view === 'overview') return store.setState({ overviewSidebar: !store.getState().overviewSidebar })
      const s = store.getState().sidebar
      setSidebar({ ...s, open: !s.open })
    },
    setSidebarWidth: (width, persist = true) => setSidebar({ ...store.getState().sidebar, width: clampWidth(width) }, persist),
    setGroup: (name, open) => {
      store.setState((s) => ({ groups: { ...s.groups, [name]: open } }))
      writeSidebar(store.getState().sidebar, store.getState().groups)
    },
    setTab: (tab) => store.setState({ tab }),
    setViewState: (view) => {
      if (store.getState().view === view) return
      // The Overview starts with the sidebar closed, docked or drawer. The Map gets its own stored choice back.
      store.setState(view === 'overview' ? { view, overviewSidebar: false, drawer: false, drawerInstant: true } : { view })
    },
    setMenuOpen: (menuOpen) => store.setState({ menuOpen }),
    setSendOpen: (sendOpen) => store.setState({ sendOpen }),
    setHowToOpen: (howToOpen) => store.setState({ howToOpen }),
    setShortcutsOpen: (shortcutsOpen) => store.setState({ shortcutsOpen }),
    openLesson: (id, opener) => store.setState({ lesson: { id, opener } }),
    closeLesson: () => store.setState((s) => (s.lesson === undefined ? s : { lesson: undefined })),
    setLineKeyOpen: (lineKeyOpen) => store.setState({ lineKeyOpen }),
    askLinkPicker: () => store.setState((s) => ({ linkPicker: s.linkPicker + 1 })),
    askComposer: (draft) => store.setState((s) => ({ composer: s.composer + 1, composerDraft: draft })),
    setTool: (tool) => store.setState({ tool }),
    setSpaceHand: (spaceHand) => store.setState({ spaceHand }),
    setEditing: (editing) => store.setState({ editing }),
  }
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
