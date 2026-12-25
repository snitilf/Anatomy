import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { DUR } from '../app/motion'
import { headOf } from '../layer/arrow'
import type { Mark } from '../layer/model'
import type { Point } from '../layout/geometry'
import { centerLine } from './stroke'
import styles from './whiteboard.module.css'

/** The corners of a clean shape, as pieces of line. */
function piecesOf(mark: Mark, scale: number): Point[][] {
  if (mark.kind === 'arrow') {
    const [left, right] = headOf(mark.from, mark.to, scale)
    return [
      [mark.from, mark.to],
      [left, mark.to, right],
    ]
  }
  if (mark.kind === 'stroke') return [mark.points]
  const { x, y, width, height } = mark
  return [
    Array.from({ length: 73 }, (_, i) => {
      const t = (i / 72) * Math.PI * 2
      return { x: x + width / 2 + (Math.cos(t) * width) / 2, y: y + height / 2 + (Math.sin(t) * height) / 2 }
    }),
  ]
}

/** The place on the pieces that is nearest to `p`. */
function nearest(p: Point, pieces: readonly Point[][]): Point {
  let best = p
  let least = Infinity
  for (const piece of pieces)
    for (const [i, b] of piece.entries()) {
      const a = piece[i - 1]
      if (!a) continue
      const [dx, dy] = [b.x - a.x, b.y - a.y]
      const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      const q = { x: a.x + dx * t, y: a.y + dy * t }
      const away = Math.hypot(p.x - q.x, p.y - q.y)
      if (away < least) [best, least] = [q, away]
    }
  return best
}

/** Points along a saved line close enough together that each can go its own short way. */
function dense(line: readonly Point[]): Point[] {
  return line.flatMap((b, i) => {
    const a = line[i - 1]
    if (!a) return [b]
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6))
    return Array.from({ length: steps }, (_, s) => ({ x: a.x + ((b.x - a.x) * (s + 1)) / steps, y: a.y + ((b.y - a.y) * (s + 1)) / steps }))
  })
}

/**
 * The drawn lines go to the nearest place on the clean shape, in one short change that keeps the size and the place. Then the
 * shape itself, `children`, is there.
 */
export function Settling({ lines, mark, scale, children }: { lines: readonly (readonly Point[])[]; mark: Mark; scale: number; children: ReactNode }) {
  const path = useRef<SVGPathElement>(null)
  const [settled, setSettled] = useState(false)
  // Read once: a change of the mark while it settles is drawn when it has.
  const start = useRef({ lines, mark, scale })
  useLayoutEffect(() => {
    const pieces = piecesOf(start.current.mark, start.current.scale)
    const ways = start.current.lines.map((line) => dense(line).map((p) => ({ p, q: nearest(p, pieces) })))
    const draw = (t: number) =>
      path.current?.setAttribute('d', ways.map((way) => centerLine(way.map(({ p, q }) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })))).join(''))
    draw(0)
    let began: number | undefined
    let frame = requestAnimationFrame(function step(now) {
      began ??= now
      const left = 1 - Math.min(1, (now - began) / DUR.base)
      if (left === 0) {
        setSettled(true)
        return
      }
      draw(1 - left ** 3)
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  return settled ? children : <path ref={path} className={styles.shape} />
}
