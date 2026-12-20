import { useEffect, useLayoutEffect, useMemo, useRef, type HTMLAttributes, type KeyboardEvent, type RefObject } from 'react'
import { editsText } from '../commands/keys'
import { useRowActions, type RowActions } from './actions'
import type { RowRef } from './brief'
import { isLive, liveAll } from './fold'
import { onOverviewTab, overviewMemory, rememberRow, rememberScroll } from './memory'
import { takeReveal, usePage, type Page } from './pageState'
import { DOUBLE_CLICK } from './scroll'

/** The elements the arrow keys walk, in document order: the rows of the sections and their block heads. */
const WALK = '[data-table] [data-row], [data-table] [data-head]'
const ROWS = '[data-table] [data-row]'

/** The attributes of one row. Spread them on the row element. */
export type RowProps = HTMLAttributes<HTMLElement> & { 'data-row': string; 'data-type'?: string; 'data-id'?: string; 'data-picked': boolean }

export interface RowKeys {
  /** The attributes of a row: its key, its role, `picked` as its open state, click, double click, Space and Enter. The tab stop is kept by the hook. */
  rowProps(row: RowRef, picked: boolean): RowProps
  /** The attributes of the list that holds the rows: its name, and the mark that leaves the app's single-key shortcuts working. */
  listProps(label: string): HTMLAttributes<HTMLElement> & { 'data-shortcuts': string }
  /** The actions the keys use, for the buttons beside them. */
  actions: RowActions
}

/**
 * The keyboard of the rows, over the `[data-row]` elements inside `containerRef`, which is the element that scrolls:
 * ArrowUp, ArrowDown, J and K move focus through the rows and block heads in document order, Home and End jump,
 * Space and a click open the row in place, Enter and a double click open it on the map, and Escape closes it.
 * One row is the Tab stop: the one last focused, else the open one, else the first.
 * It also keeps the scroll and the focus of the page when the user comes back from the map, and takes the user to the row
 * that "Show on Overview" asked for. Rows have a `scroll-margin-top` equal to the sticky stack above them.
 */
export function useRowKeys(containerRef: RefObject<HTMLElement | null>): RowKeys {
  const actions = useRowActions()
  const page = usePage()
  const latest = useRef<{ actions: RowActions; page: Page }>({ actions, page })
  useLayoutEffect(() => {
    latest.current = { actions, page }
  })
  const { boardId } = page

  // The row the Tab key lands on.
  const stopKey = useRef<string | undefined>(undefined)
  // The row of the last click, for a double click whose second click lands elsewhere because the first one moved the page.
  const recent = useRef<{ row: RowRef; at: number } | undefined>(undefined)

  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    const sync = () => {
      const rows = [...root.querySelectorAll<HTMLElement>(ROWS)]
      const want = stopKey.current ?? latest.current.page.picked ?? overviewMemory(boardId).row
      // A folded row is never the stop, and it keeps no stop it had before it was folded.
      const here = rows.filter(isLive)
      const stop = here.find((r) => r.dataset['row'] === want) ?? here[0]
      for (const row of rows) {
        const value = row === stop ? '0' : '-1'
        if (row.getAttribute('tabindex') !== value) row.setAttribute('tabindex', value)
      }
    }
    sync()
    const observer = new MutationObserver(sync)
    // A fold that find in page opens only changes `hidden`, and a fold that closes sets `inert`.
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'inert'] })
    const onFocusIn = (event: FocusEvent) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>(ROWS)
      if (row?.dataset['row']) {
        stopKey.current = row.dataset['row']
        sync()
      }
    }
    root.addEventListener('focusin', onFocusIn)
    return () => {
      observer.disconnect()
      root.removeEventListener('focusin', onFocusIn)
    }
  }, [containerRef, boardId])

  // Row keys and Escape, from anywhere inside the page that is not a field.
  useEffect(() => {
    const root = containerRef.current
    if (!root) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      const target = event.target as HTMLElement
      if (editsText(target)) return
      const { actions: act, page: pg } = latest.current
      if (event.key === 'Escape') {
        if (pg.picked !== null) {
          event.preventDefault()
          act.clear()
        }
        return
      }
      const step = event.key === 'ArrowDown' || event.key === 'j' ? 1 : event.key === 'ArrowUp' || event.key === 'k' ? -1 : 0
      const edge = event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : undefined
      if (step === 0 && !edge) return
      if (target.closest('[role="tablist"], [role="menu"], [role="dialog"], dialog, input, select')) return
      const all = liveAll(root, WALK)
      const here = target.closest<HTMLElement>('[data-row], [data-head]')
      // Only a row, a head, or the page itself starts a walk: the buttons of the page keep their keys.
      if (!here && target !== root && target !== document.body) return
      const at = here ? all.indexOf(here) : -1
      const next = edge === 'first' ? all[0] : edge === 'last' ? all[all.length - 1] : here ? all[at + step] : step === 1 ? all[0] : all[all.length - 1]
      event.preventDefault()
      if (!next) return
      next.focus({ preventScroll: true })
      next.scrollIntoView({ block: 'nearest' })
    }
    // Opening a row can close another above it, and the page then moves under the pointer. A second click of the same double click
    // that lands on another row or on the gap is the first row's: it opens that row on the map, and no other row hears it.
    let rerouted = false
    const onClick = (event: MouseEvent) => {
      if (event.detail < 2) return
      const last = recent.current
      if (!last || performance.now() - last.at > DOUBLE_CLICK) return
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')
      if (row?.dataset['row'] === last.row.key) return
      event.stopPropagation()
      rerouted = true
    }
    const onDoubleClick = (event: MouseEvent) => {
      if (!rerouted) return
      rerouted = false
      event.stopPropagation()
      const last = recent.current
      recent.current = undefined
      if (last) latest.current.actions.openOnMap(last.row)
    }
    const onScroll = () => rememberScroll(boardId, root.scrollTop)
    root.addEventListener('click', onClick, true)
    root.addEventListener('dblclick', onDoubleClick, true)
    root.addEventListener('keydown', onKeyDown)
    root.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      root.removeEventListener('click', onClick, true)
      root.removeEventListener('dblclick', onDoubleClick, true)
      root.removeEventListener('keydown', onKeyDown)
      root.removeEventListener('scroll', onScroll)
    }
  }, [containerRef, boardId])

  // A list key (1 to 4) or a pair: the row that had focus is about to go, so the page keeps focus for the next key.
  useEffect(() => onOverviewTab(() => containerRef.current?.focus({ preventScroll: true })), [containerRef])

  // Coming to the page: the scroll returns, a reveal goes to its row, and focus returns to the row the user left from.
  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    const reveal = takeReveal(boardId)
    const memory = overviewMemory(boardId)
    if (!reveal) root.scrollTop = memory.scroll
    const key = reveal ?? memory.row
    let live = true
    const find = (k: string) => liveAll(root, ROWS).find((r) => r.dataset['row'] === k)
    const go = () => {
      if (!live) return
      const row = key ? find(key) : undefined
      if (row) {
        row.focus({ preventScroll: true })
        // A row that "Show on Overview" asked for goes to the middle. The row the user left from is brought in only when it is out of view.
        row.scrollIntoView({ block: reveal ? 'center' : 'nearest' })
      } else if (!root.contains(document.activeElement)) {
        // Nothing to go back to: the page itself has focus, so its keys work and Escape from the drawer comes back to it.
        root.focus({ preventScroll: true })
      }
    }
    // Once the page has its final height, the groups and the fonts have settled.
    requestAnimationFrame(() => requestAnimationFrame(go))
    return () => {
      live = false
    }
    // Only when the page opens.
  }, [containerRef, boardId])

  // One object for the life of the page, so memoized rows are not asked to draw again when something else changes.
  return useMemo<RowKeys>(
    () => ({
      actions,
      listProps: (label) => ({ 'aria-label': label, 'data-shortcuts': '' }),
      rowProps(row, picked) {
        const { target } = row
        return {
          role: 'button',
          'aria-expanded': picked,
          'data-picked': picked,
          'data-row': row.key,
          ...(target.type !== 'board' ? { 'data-type': target.type, 'data-id': target.id } : {}),
          onClick: (event) => {
            // Selecting the text of the row to copy it is not a pick.
            const selection = window.getSelection()
            if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode) && event.detail < 2) return
            recent.current = { row, at: performance.now() }
            latest.current.actions.pick(row)
          },
          onDoubleClick: () => latest.current.actions.openOnMap(row),
          onFocus: () => rememberRow(boardId, row.key),
          onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.target !== event.currentTarget) return
            if (event.key === 'Enter') {
              event.preventDefault()
              latest.current.actions.openOnMap(row)
            } else if (event.key === ' ') {
              event.preventDefault()
              latest.current.actions.pick(row)
            }
          },
        }
      },
    }),
    [actions, boardId],
  )
}
