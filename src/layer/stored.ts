import type { Board } from '../board/schema'
import { placeCards } from '../layout/cards'
import { arrowIn, boxesOf, GAP, pick, strokeOf, type Boxes } from './arrow'
import type { Arrow, ArchiveEntry, ArrowEnd, Layer, Mark, StoredLayer } from './model'

/**
 * The layer between the page and a file or the store of this browser. An older Anatomy refuses a file with a kind of mark that it
 * does not know, and the user sees none of their notes. So an arrow is stored as a line of the pen, which every version of the
 * format reads and draws, and what its ends stick to is in `arrows`, a field that an older version leaves out.
 */

/** An end stands `GAP` away from its part. In a group, `pick` asks for a part twice as near as this. */
const FOUND = GAP * 2 + 2

type Entries = NonNullable<StoredLayer['arrows']>
type FileMark = StoredLayer['marks'][number]

export function storedLayer(layer: Layer): StoredLayer {
  const arrows: Entries = {}
  const line = (mark: Mark): FileMark => {
    if (mark.kind !== 'arrow') return mark
    const { from, to, kind: _arrow, ...rest } = mark
    arrows[mark.id] = { ...(from.on ? { from: from.on } : {}), ...(to.on ? { to: to.on } : {}) }
    return { ...rest, kind: 'stroke', points: strokeOf({ x: from.x, y: from.y }, { x: to.x, y: to.y }) }
  }
  const marks = layer.marks.map(line)
  const archive = layer.archive.map((e): StoredLayer['archive'][number] => (e.type === 'mark' ? { ...e, item: line(e.item) } : e))
  return { ...layer, marks, archive, ...(Object.keys(arrows).length > 0 ? { arrows } : {}) }
}

/**
 * The layer as the page holds it. A line that is an arrow and has no entry was saved by an older Anatomy, so its ends stick to the
 * parts that they point at.
 */
export function layerOf({ arrows = {}, ...rest }: StoredLayer, board: Board | undefined): Layer {
  let boxes: Boxes | undefined
  const find = (p: ArrowEnd, other: ArrowEnd): ArrowEnd => {
    if (!board || board.id !== rest.boardId) return p
    boxes ??= boxesOf(board, placeCards(board, rest))
    const on = pick(boxes, p, FOUND, other)
    return on ? { ...p, on } : p
  }
  const mark = (stored: FileMark): Mark => {
    const ends = stored.kind === 'stroke' ? arrowIn(stored.points) : undefined
    if (stored.kind !== 'stroke' || !ends) return stored
    const { points: _line, kind: _stroke, ...own } = stored
    const [from, to] = ends
    const entry = Object.hasOwn(arrows, stored.id) ? arrows[stored.id] : undefined
    const held = (p: ArrowEnd, on: ArrowEnd['on']) => (on ? { ...p, on } : p)
    const arrow: Pick<Arrow, 'from' | 'to'> = entry ? { from: held(from, entry.from), to: held(to, entry.to) } : { from: find(from, to), to: find(to, from) }
    return { ...own, kind: 'arrow', ...arrow }
  }
  // In the order of the file, so a layer that did not change is written as it was.
  return { ...rest, marks: rest.marks.map(mark), archive: rest.archive.map((e): ArchiveEntry => (e.type === 'mark' ? { ...e, item: mark(e.item) } : e)) }
}

/** The layer as it is written to `.anatomy/layer.json`. */
export function serializeLayer(layer: Layer): string {
  return `${JSON.stringify(storedLayer(layer), null, 2)}\n`
}
