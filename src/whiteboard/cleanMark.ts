import type { Point, Rect } from '../layout/geometry'
import { arrowAt, REACH, roundPoint, sharpLine, type Boxes } from '../layer/arrow'
import type { Mark } from '../layer/model'
import { tidy, type Clean } from './tidy'

type Stroke = Extract<Mark, { kind: 'stroke' }>

/** The head belongs to a shaft that was drawn this short a time before it. A later line is a line of its own. */
const TOGETHER_MS = 4000

const boxPoints = ({ x, y, width, height }: Rect): Point[] =>
  sharpLine([
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
    { x, y },
  ])

function shapeOf(clean: Clean, zoom: number, boxes: Boxes) {
  const onBoard = (p: Point): Point => ({ x: p.x / zoom, y: p.y / zoom })
  if (clean.kind === 'arrow') return { kind: 'arrow' as const, ...arrowAt(onBoard(clean.from), onBoard(clean.to), boxes, REACH / zoom) }
  const { x, y, width, height } = clean.rect
  const rect = { ...roundPoint(onBoard({ x, y })), width: Math.round((width / zoom) * 10) / 10, height: Math.round((height / zoom) * 10) / 10 }
  return clean.kind === 'circle' ? { kind: 'ellipse' as const, ...rect } : { kind: 'stroke' as const, points: boxPoints(rect) }
}

/**
 * The clean mark in the place of a line of the pen, and the lines that it takes the place of, or nothing when the line is not
 * clearly a shape. `before` is the mark that was made just before it, which can be the shaft of an arrow.
 */
export function cleanMark(line: Stroke, before: Mark | undefined, zoom: number, boxes: Boxes): { lines: Stroke[]; mark: Mark } | undefined {
  const shaft = before?.kind === 'stroke' && Date.parse(line.createdAt) - Date.parse(before.createdAt) <= TOGETHER_MS ? before : undefined
  const onScreen = ({ points }: Stroke) => points.map((p) => ({ x: p.x * zoom, y: p.y * zoom }))
  const clean = tidy(onScreen(line), shaft && onScreen(shaft))
  if (!clean) return undefined
  const lines = clean.kind === 'arrow' && clean.joined && shaft ? [shaft, line] : [line]
  const { id, createdAt, note } = lines[0] as Stroke
  return { lines, mark: { id, createdAt, ...(note === undefined ? {} : { note }), ...shapeOf(clean, zoom, boxes) } }
}
