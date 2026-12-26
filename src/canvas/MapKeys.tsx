import { useEffect, useRef } from 'react'
import { useOptionsStore, useReactFlowStoreApi } from '@xyflow/react'
import type { Board } from '../board/schema'
import type { Rect } from '../layout/geometry'
import { DIRECTIONS, nearestInDirection, tabOrder } from './focusOrder'

const PART = '.react-flow__node-card'
const NAME = '[data-group-name]'
const STOP = `.react-flow__node, .react-flow__edge, ${NAME}`

/**
 * The keys of the map that React Flow does not give. Tab goes through the parts in reading order, each box's name before
 * its parts, and then the lines,
 * and an arrow key on a part moves focus to the nearest part that way. An arrow key never moves a part: that is move mode.
 * Tab into the map from the keyboard lands on the first part, or on the last line when it came from behind. The name of
 * the first part's box is one Shift+Tab before it.
 */
export function MapKeys({ board, rects, far }: { board: Board; rects: () => Readonly<Record<string, Rect>>; far: boolean }) {
  const { optionsStore } = useReactFlowStoreApi()
  const root = useOptionsStore((s) => s.domNode)
  const latest = useRef({ board, rects, far })
  useEffect(() => {
    latest.current = { board, rects, far }
  })
  useEffect(() => {
    if (!root) return
    // Which way a Tab that is on its way into the map came from, until the focus it caused has landed.
    let coming: 'forward' | 'back' | 'rest' | undefined
    const stops = () => [...root.querySelectorAll<HTMLElement>(STOP)].filter((el) => el.tabIndex >= 0)
    const part = (id: string) => root.querySelector<HTMLElement>(`${PART}[data-id="${CSS.escape(id)}"]`)
    const line = (id: string) => root.querySelector<HTMLElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"]`)
    const name = (group: string) => root.querySelector<HTMLElement>(`[data-group-name="${CSS.escape(group)}"]`)
    /** The parts with the names of their boxes, then the lines, as far as the map has them to focus. */
    const sequence = () => {
      const { board, rects } = latest.current
      const order = tabOrder(board, rects())
      const groups = new Map(board.components.map((c) => [c.id, c.group]))
      const named = new Set<string>()
      const parts = order.parts.flatMap((id) => {
        const group = groups.get(id)
        if (group === undefined || named.has(group)) return [part(id)]
        named.add(group)
        return [name(group), part(id)]
      })
      return [...parts, ...order.lines.map(line)].filter((el): el is HTMLElement => !!el && el.tabIndex >= 0)
    }
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || latest.current.far || event.ctrlKey || event.metaKey || event.altKey) return
      const at = event.target instanceof Element ? event.target.closest<HTMLElement>(STOP) : null
      if (!at || !root.contains(at)) {
        // Focus at rest on the map itself, after Escape, goes back to the part it came from. Only when there is none does Tab start the order.
        coming = event.shiftKey ? 'back' : event.target === root ? 'rest' : 'forward'
        window.setTimeout(() => (coming = undefined), 0)
        return
      }
      const list = sequence()
      const here = list.indexOf(at)
      if (here < 0) return
      const there = list[here + (event.shiftKey ? -1 : 1)]
      if (there) {
        event.preventDefault()
        // The map brings a name into view itself; the browser would scroll the map's box under it.
        there.focus({ preventScroll: there.matches(NAME) })
        return
      }
      // Past the ends focus leaves the map: it leaves from the first or the last stop in the page, whatever the map's own order is.
      const edge = event.shiftKey ? stops()[0] : stops().at(-1)
      if (!edge) return
      optionsStore.setState({ autoPanOnNodeFocus: false })
      edge.focus({ preventScroll: true })
      optionsStore.setState({ autoPanOnNodeFocus: true })
    }
    // The map hears an arrow key after the commands, which keep it for the steps of a walkthrough.
    const onArrow = (event: KeyboardEvent) => {
      const direction = DIRECTIONS[event.key]
      const from = event.target instanceof Element ? event.target.closest<HTMLElement>(PART) : null
      if (!direction || !from || latest.current.far || event.ctrlKey || event.metaKey || event.altKey) return
      // React Flow moves a focused part with the arrow keys. It does not hear this one.
      event.preventDefault()
      event.stopPropagation()
      const to = nearestInDirection(latest.current.rects(), from.dataset.id ?? '', direction)
      if (to !== undefined) part(to)?.focus()
    }
    const onFocus = (event: FocusEvent) => {
      // The Tab moves the focus before any other focus can land, so only the first focus after it is the Tab's. A later one,
      // such as a part or a line focused from code, is left where it was put.
      const way = coming
      coming = undefined
      const at = event.target instanceof Element ? event.target.closest<HTMLElement>(STOP) : null
      if (!way || !at || !root.contains(at)) return
      const from = event.relatedTarget instanceof Element ? event.relatedTarget.closest(STOP) : null
      if (from && root.contains(from)) return
      const list = sequence()
      const first = way === 'back' ? list.at(-1) : way === 'rest' && at !== stops()[0] ? at : list.find((el) => !el.matches(NAME))
      if (first && first !== at) first.focus()
    }
    document.addEventListener('keydown', onTab, true)
    document.addEventListener('focusin', onFocus)
    root.addEventListener('keydown', onArrow, true)
    return () => {
      document.removeEventListener('keydown', onTab, true)
      document.removeEventListener('focusin', onFocus)
      root.removeEventListener('keydown', onArrow, true)
    }
  }, [optionsStore, root])
  return null
}
