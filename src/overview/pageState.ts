import { useEffect, useLayoutEffect, useMemo } from 'react'
import { create } from 'zustand'
import type { Selection } from '../app/state'
import { useAppStore, useAppStoreApi } from '../app/store'
import { rowOfSelection, type RowRef } from './brief'
import { onOverviewTab, overviewMemory, rememberRow } from './memory'
import type { Between } from './pageModel'

/** What the page remembers for one board. It lives for the session, so a trip to the map loses nothing. */
export interface PageState {
  /** What the filter field holds. One filter narrows every section. */
  query: string
  /** The undecided-only toggle: parts and connections the agent proposed and the user has not decided. */
  undecided: boolean
  /** The pair of ends the Connections list is narrowed to, when a bundle on the map sent the user here. */
  between: Between | undefined
  /** The keys of the closed blocks: a group id, `other`, `yours`, or `questions:<kind>`. */
  closed: ReadonlySet<string>
  /** The one picked row, by key. A row is shown as picked only when its key equals this. */
  picked: string | null
  /** "Show all" toggles, by name. */
  more: Readonly<Record<string, boolean>>
}

const FRESH: PageState = { query: '', undecided: false, between: undefined, closed: new Set(), picked: null, more: {} }

/** What the page keeps out of the drawn state: nothing here draws, so it is plain data. */
interface Hidden {
  /** What the app selected when the row was picked. */
  pickedTarget: Selection | undefined
  /** The pair as last written to the product's memory, to tell an outside change from our own. */
  memBetween: string
  /** A row to scroll to and focus once: "Show on Overview". */
  reveal: string | undefined
  /** The memory object this page last wrote to. The product starts a new one when the board changes. */
  memObj: object | undefined
}

const hidden = new Map<string, Hidden>()
const hiddenOf = (boardId: string): Hidden => {
  let h = hidden.get(boardId)
  if (!h) {
    h = { pickedTarget: undefined, memBetween: '', reveal: undefined, memObj: undefined }
    hidden.set(boardId, h)
  }
  return h
}

const useStore = create<{ pages: Readonly<Record<string, PageState>> }>(() => ({ pages: {} }))

const read = (boardId: string): PageState => useStore.getState().pages[boardId] ?? FRESH

function write(boardId: string, patch: Partial<PageState>): void {
  useStore.setState((s) => ({ pages: { ...s.pages, [boardId]: { ...(s.pages[boardId] ?? FRESH), ...patch } } }))
}

const pairKey = (b: Between | undefined) => (b ? `${b.a}|${b.b}` : '')

/** Whether two selections are the same thing. No selection and the board are the same. */
export function sameSelection(a: Selection | undefined, b: Selection | undefined): boolean {
  const x = a ?? { type: 'board' as const }
  const y = b ?? { type: 'board' as const }
  if (x.type !== y.type) return false
  return 'id' in x && 'id' in y ? x.id === y.id : true
}

/** Mirrors the closed blocks into the product's memory, which "Show on Overview" opens groups in. */
function mirrorClosed(boardId: string, closed: ReadonlySet<string>): void {
  const memory = overviewMemory(boardId)
  memory.closed.clear()
  for (const key of closed) memory.closed.add(key)
}

/**
 * Takes in what the product's commands changed while this page was not drawn or was not asking: the pair (a bundle on the
 * map, keys 1 to 4), the blocks a reveal opened, and the row a reveal points at.
 * `always` is for a command that just fired, which counts as a change even when the value is the same.
 */
function adoptMemory(boardId: string, always: boolean): void {
  const memory = overviewMemory(boardId)
  const h = hiddenOf(boardId)
  const page = read(boardId)
  if (h.memObj !== undefined && h.memObj !== memory && !always && !memory.reveal) {
    // The product started a fresh memory (another board was open in between): put this page's choices back into it.
    h.memObj = memory
    memory.between = page.between
    h.memBetween = pairKey(page.between)
    mirrorClosed(boardId, page.closed)
    return
  }
  h.memObj = memory
  const patch: Partial<PageState> = {}
  if (always || memory.reveal || pairKey(memory.between) !== h.memBetween) {
    patch.between = memory.between
    h.memBetween = pairKey(memory.between)
  }
  if (memory.reveal) {
    // revealRow closed nothing and opened one group: what the memory no longer closes is open here too.
    const closed = new Set([...page.closed].filter((key) => memory.closed.has(key)))
    if (closed.size !== page.closed.size) patch.closed = closed
    h.reveal = memory.row
    memory.reveal = false
    if (memory.row) {
      patch.picked = memory.row
      h.pickedTarget = undefined
    }
  }
  if (Object.keys(patch).length > 0) write(boardId, patch)
}

/** Brings the product's selection and ours together: a selection that is not the picked row's target re-derives the picked row. */
function reconcile(boardId: string, selection: Selection | undefined): void {
  const page = read(boardId)
  const h = hiddenOf(boardId)
  if (page.picked !== null && h.pickedTarget && sameSelection(selection, h.pickedTarget)) return
  // A reveal picks a row before the selection is known: the selection of the same row keeps it.
  const derived = rowOfSelection(selection)
  if (page.picked !== null && h.pickedTarget === undefined && derived === page.picked) {
    h.pickedTarget = selection
    return
  }
  if (derived === page.picked) return
  h.pickedTarget = derived ? selection : undefined
  write(boardId, { picked: derived })
}

const bridges = new Map<string, { count: number; stop: () => void }>()

/** Installs, once per board however many components ask, the listeners that keep the page and the product's memory together. */
function useBridge(boardId: string): void {
  const store = useAppStoreApi()
  useLayoutEffect(() => {
    if (!boardId) return
    adoptMemory(boardId, false)
    reconcile(boardId, store.getState().selection)
  }, [boardId, store])
  useEffect(() => {
    if (!boardId) return
    let bridge = bridges.get(boardId)
    if (!bridge) {
      const stops = [
        onOverviewTab(() => adoptMemory(boardId, true)),
        store.subscribe((state, before) => {
          if (state.selection !== before.selection) reconcile(boardId, state.selection)
        }),
      ]
      bridge = { count: 0, stop: () => stops.forEach((stop) => stop()) }
      bridges.set(boardId, bridge)
    }
    bridge.count++
    return () => {
      const b = bridges.get(boardId)
      if (!b) return
      b.count--
      if (b.count === 0) {
        b.stop()
        bridges.delete(boardId)
      }
    }
  }, [boardId, store])
}

/** The row a "Show on Overview" asked for, once. The page scrolls to it and focuses it. */
export function takeReveal(boardId: string): string | undefined {
  adoptMemory(boardId, false)
  const h = hiddenOf(boardId)
  const key = h.reveal
  h.reveal = undefined
  return key
}

/** Sets or clears the picked row in the state only. The actions in `actions.ts` are what the page calls. */
export function setPicked(boardId: string, row: RowRef | null): void {
  hiddenOf(boardId).pickedTarget = row?.target
  if (row) rememberRow(boardId, row.key)
  write(boardId, { picked: row ? row.key : null })
}

/** What the app selected when the picked row was picked, for the actions that clear it. */
export function pickedTarget(boardId: string): Selection | undefined {
  return hiddenOf(boardId).pickedTarget
}

/** The page of one board, outside a component: for the actions and the keys. */
export function pageOf(boardId: string): PageState {
  return read(boardId)
}

/** The state of the page of one board, with its setters. */
export interface Page extends PageState {
  boardId: string
  setQuery(query: string): void
  setUndecided(on: boolean): void
  setBetween(between: Between | undefined): void
  /** Opens or closes one block. */
  toggleGroup(key: string): void
  /** Opens a block that is closed, and leaves an open one open. Find in page uses it. */
  openGroup(key: string): void
  /** Whether the filter has text. While it does, every block is shown open and the toggles do nothing. */
  filtering: boolean
  /** Whether a block is closed. Always false while the filter has text, so a match is never hidden. */
  isClosed(key: string): boolean
  isPicked(key: string): boolean
  toggleMore(key: string): void
  /** Shows the rest of a list that is folded, and leaves an open one open. Find in page uses it. */
  openMore(key: string): void
  isMore(key: string): boolean
}

/**
 * The page of the open board: filter, closed blocks, picked row and "show all" toggles, in one store keyed by the board's id.
 * It is bridged to the product's `overviewMemory`, to the list keys (`onOverviewTab`) and to "Show on Overview" (`revealRow`),
 * and it follows a selection made in the sidebar or on the map.
 */
export function usePage(): Page {
  const boardId = useAppStore((s) => s.board?.id ?? '')
  useBridge(boardId)
  const state = useStore((s) => s.pages[boardId]) ?? FRESH
  return useMemo<Page>(() => {
    const set = (patch: Partial<PageState>) => write(boardId, patch)
    const filtering = state.query.trim() !== ''
    return {
      ...state,
      boardId,
      filtering,
      setQuery: (query) => set({ query }),
      setUndecided: (undecided) => set({ undecided }),
      setBetween(between) {
        overviewMemory(boardId).between = between
        hiddenOf(boardId).memBetween = pairKey(between)
        set({ between })
      },
      toggleGroup(key) {
        if (read(boardId).query.trim() !== '') return
        const closed = new Set(read(boardId).closed)
        if (closed.has(key)) closed.delete(key)
        else closed.add(key)
        mirrorClosed(boardId, closed)
        set({ closed })
      },
      openGroup(key) {
        const closed = read(boardId).closed
        if (!closed.has(key)) return
        const next = new Set(closed)
        next.delete(key)
        mirrorClosed(boardId, next)
        set({ closed: next })
      },
      isPicked: (key) => state.picked === key,
      isClosed: (key) => !filtering && state.closed.has(key),
      toggleMore(key) {
        const more = read(boardId).more
        set({ more: { ...more, [key]: !more[key] } })
      },
      openMore(key) {
        const more = read(boardId).more
        if (more[key]) return
        set({ more: { ...more, [key]: true } })
      },
      isMore: (key) => state.more[key] === true,
    }
  }, [boardId, state])
}
