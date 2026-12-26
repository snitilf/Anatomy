import type { Board } from '../board/schema'
import { placeCards } from '../layout/cards'
import { arrowIn, boxesOf, GAP, pick, strokeOf, type Boxes } from './arrow'
import type { Arrow, ArchiveEntry, ArrowEnd, FileNote, Layer, Mark, Note, StoredLayer } from './model'

/**
 * The layer between the page and a file or the store of this browser. An older Anatomy refuses a file with a kind of mark or of
 * note target that it does not know, and the user sees none of their notes. So an arrow is stored as a line of the pen, which every
 * version of the format reads and draws, and what its ends stick to is in `arrows`. A note on a box is stored as a note on the
 * board, and the box is in `groupNotes`. An older version leaves both fields out.
 */

/** An end stands `GAP` away from its part. In a group, `pick` asks for a part twice as near as this. */
const FOUND = GAP * 2 + 2

type Entries = NonNullable<StoredLayer['arrows']>
type FileMark = StoredLayer['marks'][number]
type Boxed = NonNullable<StoredLayer['groupNotes']>

export function storedLayer(layer: Layer): StoredLayer {
  const arrows: Entries = {}
  const line = (mark: Mark): FileMark => {
    if (mark.kind !== 'arrow') return mark
    const { from, to, kind: _arrow, ...rest } = mark
    arrows[mark.id] = { ...(from.on ? { from: from.on } : {}), ...(to.on ? { to: to.on } : {}) }
    return { ...rest, kind: 'stroke', points: strokeOf({ x: from.x, y: from.y }, { x: to.x, y: to.y }) }
  }
  const groupNotes: Boxed = {}
  const words = (note: Note): FileNote => {
    const { target } = note
    // Only a note on a box changes, so a note that is not whole is still handed to the store.
    if (target?.type !== 'group') return { ...note, target }
    groupNotes[note.id] = { id: target.id, fingerprint: note.targetFingerprint }
    return { ...note, target: { type: 'board' }, targetFingerprint: target.board }
  }
  const notes = layer.notes.map(words)
  const marks = layer.marks.map(line)
  const archive = layer.archive.map((e): StoredLayer['archive'][number] => {
    if (e.type === 'mark') return { ...e, item: line(e.item) }
    return e.type === 'note' ? { ...e, item: words(e.item) } : e
  })
  return {
    ...layer,
    notes,
    marks,
    archive,
    ...(Object.keys(arrows).length > 0 ? { arrows } : {}),
    ...(Object.keys(groupNotes).length > 0 ? { groupNotes } : {}),
  }
}

/**
 * The layer as the page holds it. A line that is an arrow and has no entry was saved by an older Anatomy, so its ends stick to the
 * parts that they point at.
 */
export function layerOf({ arrows = {}, groupNotes = {}, ...rest }: StoredLayer, board: Board | undefined): Layer {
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
  // Only a note that the file holds as one on the board can be about a box.
  const words = (stored: FileNote): Note => {
    const entry = stored.target.type === 'board' && Object.hasOwn(groupNotes, stored.id) ? groupNotes[stored.id] : undefined
    return entry ? { ...stored, target: { type: 'group', id: entry.id, board: stored.targetFingerprint }, targetFingerprint: entry.fingerprint } : stored
  }
  // In the order of the file, so a layer that did not change is written as it was.
  const archive = rest.archive.map((e): ArchiveEntry => (e.type === 'mark' ? { ...e, item: mark(e.item) } : { ...e, item: words(e.item) }))
  return { ...rest, notes: rest.notes.map(words), marks: rest.marks.map(mark), archive }
}

/** The layer as it is written to `.anatomy/layer.json`. */
export function serializeLayer(layer: Layer): string {
  return `${JSON.stringify(storedLayer(layer), null, 2)}\n`
}
