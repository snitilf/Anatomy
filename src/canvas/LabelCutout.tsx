import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { readTint } from './labelTint'
import styles from './RelationshipEdge.module.css'
import { must } from '../util/must.ts'

/** One line of the label's words, with its padding, in layout pixels from the top left of the label. */
interface Measured {
  lines: readonly Line[]
  /** The middle of the label, which the group areas are placed from. */
  centerX: number
  centerY: number
}

interface Line {
  left: number
  top: number
  width: number
  height: number
}

const UNMEASURED: Measured = { lines: [], centerX: 0, centerY: 0 }

const round = (n: number) => Math.round(n * 2) / 2

function same(a: Measured, b: Measured): boolean {
  return (
    a.centerX === b.centerX &&
    a.centerY === b.centerY &&
    a.lines.length === b.lines.length &&
    a.lines.every(
      (l, i) =>
        l.left === must(b.lines[i]).left && l.top === must(b.lines[i]).top && l.width === must(b.lines[i]).width && l.height === must(b.lines[i]).height,
    )
  )
}

/**
 * The words of a label on their cutout. The cutout hugs each line of the words, so a short second line breaks the
 * connection no wider than the words do. Under each line sits the map color with every group area under the label painted on
 * it the way the map paints it, so the cutout matches the map on both sides of a group edge.
 * The lines are read from the page, once the words are laid out and again whenever the label changes size.
 * The areas in `tint` are placed from the middle of the label, or from the middle of its left edge when `from` is `start`:
 * a group name grows to the right from where its words begin.
 */
export function LabelCutout({ tint, from = 'middle', children }: { tint: string; from?: 'middle' | 'start'; children: ReactNode }) {
  const words = useRef<HTMLSpanElement>(null)
  // In a store, not in state: React puts what a store says on the page before the browser paints, also when it says it from
  // the report of a new size. State set there can come a frame late, with the words wrapped one way on the cutout of the other.
  const [store] = useState(() => createStore<Measured>(() => UNMEASURED))
  const { lines, centerX, centerY } = useStore(store)
  const areas = useMemo(() => readTint(tint), [tint])

  useLayoutEffect(() => {
    const span = words.current
    const pill = span?.parentElement
    if (!span || !pill) return
    const measure = () => {
      const box = pill.getBoundingClientRect()
      // The map may be zoomed: the label's own pixels are its layout size.
      const scale = pill.offsetWidth > 0 ? box.width / pill.offsetWidth : 1
      if (scale <= 0) return
      const next = [...span.getClientRects()]
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({
          left: round((r.left - box.left) / scale),
          top: round((r.top - box.top) / scale),
          width: round(r.width / scale),
          height: round(r.height / scale),
        }))
      // A row reaches 1px under the next one, so the connection never shows as a strip between two rows of words.
      for (const [i, line] of next.entries()) {
        const below = next[i + 1]
        if (below) line.height = Math.max(line.height, below.top - line.top + 1)
      }
      const measured = { lines: next, centerX: from === 'start' ? 0 : pill.offsetWidth / 2, centerY: pill.offsetHeight / 2 }
      if (!same(store.getState(), measured)) store.setState(measured)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(pill)
    return () => watch.disconnect()
  }, [children, from, store])

  return (
    <>
      {lines.map((line, i) => (
        <span
          key={i}
          className={styles.backdrop}
          data-cutout=""
          aria-hidden="true"
          style={{ left: line.left, top: line.top, width: line.width, height: line.height }}
        >
          {areas.map((a, j) => (
            <span
              key={j}
              className={styles.tint}
              data-tint=""
              style={{ left: centerX + a.left - line.left, top: centerY + a.top - line.top, width: a.width, height: a.height }}
            />
          ))}
        </span>
      ))}
      <span ref={words} className={styles.cutout}>
        {children}
      </span>
    </>
  )
}
