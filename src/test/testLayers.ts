import type { Board } from '../board/schema'
import { pointAlong, type Point } from '../layout/geometry'
import { addMark, addNote, moveCards } from '../layer/edits'
import { emptyLayer, type Layer, type Mark } from '../layer/model'
import { must } from '../util/must.ts'
import { mapSceneOf } from '../feedback/build'
import { groupTarget } from '../notes/targets'

const at = new Date('2026-05-01T10:00:00.000Z')
const iso = at.toISOString()

/**
 * A layer with every kind of thing the user can add: notes on the board, a part, a box and connections, drawings and circles that
 * go around, cross and follow parts and lines, one on empty map, and one card moved. Marks sit where the
 * solved map draws the cards and lines.
 */
export function markedLayer(board: Board): Layer {
  const [a, b, c] = board.components
  const rel = board.relationships[0]
  const other = board.relationships[1] ?? rel
  if (!a || !b || !c || !rel || !other) throw new Error('board too small')
  let layer = moveCards(emptyLayer(board.id), { [a.id]: { x: 40, y: 40 } })
  const scene = mapSceneOf(board, layer)
  const box = (id: string) => must(scene.rects[id])
  const line = (id: string): readonly Point[] => must(scene.lines.get(id))
  const on = (id: string, t: number): Point => must(pointAlong(line(id), t))
  const ra = box(a.id)
  const rb = box(b.id)
  const rc = box(c.id)

  layer = addNote(
    layer,
    board,
    {
      kind: 'question',
      text: 'What is this board for?',
      target: { type: 'board' },
    },
    at,
    'note-board1',
  )
  layer = addNote(
    layer,
    board,
    {
      kind: 'note',
      text: 'Why this part?',
      target: { type: 'component', id: a.id },
    },
    at,
    'note-part01',
  )
  layer = addNote(
    layer,
    board,
    {
      kind: 'question',
      text: 'Why this line?',
      target: { type: 'relationship', id: rel.id },
    },
    at,
    'note-line01',
  )
  // What a moved connection end of an older version becomes: a note on that connection, under the ID it had.
  layer = addNote(
    layer,
    board,
    {
      kind: 'note',
      text: `Move the end of this connection from ${must(board.components.find((x) => x.id === other.to)).label} to ${a.label}.`,
      target: { type: 'relationship', id: other.id },
    },
    at,
    'edit-moved01',
  )

  const group = must(board.groups[0])
  layer = addNote(layer, board, { kind: 'note', text: 'Split this box in two.', target: groupTarget(board, group.id) }, at, 'note-box001')

  const marks: Mark[] = [
    {
      id: 'mark-ring01',
      createdAt: iso,
      kind: 'ellipse',
      x: ra.x - 20,
      y: ra.y - 20,
      width: ra.width + 40,
      height: ra.height + 40,
      note: 'This one.',
    },
    {
      id: 'mark-ring02',
      createdAt: iso,
      kind: 'ellipse',
      x: Math.min(rb.x, rc.x) - 10,
      y: Math.min(rb.y, rc.y) - 10,
      width: Math.abs(rb.x - rc.x) + rb.width + 20,
      height: Math.abs(rb.y - rc.y) + Math.max(rb.height, rc.height) + 20,
    },
    {
      id: 'mark-trace1',
      createdAt: iso,
      kind: 'stroke',
      points: [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => on(rel.id, t)),
    },
    {
      id: 'mark-loop01',
      createdAt: iso,
      kind: 'stroke',
      note: 'Around the middle.',
      points: [
        { x: on(other.id, 0.5).x - 30, y: on(other.id, 0.5).y - 30 },
        { x: on(other.id, 0.5).x + 30, y: on(other.id, 0.5).y - 30 },
        { x: on(other.id, 0.5).x + 30, y: on(other.id, 0.5).y + 30 },
        { x: on(other.id, 0.5).x - 30, y: on(other.id, 0.5).y + 30 },
        { x: on(other.id, 0.5).x - 30, y: on(other.id, 0.5).y - 30 },
      ],
    },
    {
      id: 'mark-ring03',
      createdAt: iso,
      kind: 'ellipse',
      note: 'Nothing here.',
      x: -4000,
      y: -4000,
      width: 160,
      height: 96,
    },
    {
      id: 'mark-ring04',
      createdAt: iso,
      kind: 'ellipse',
      x: -5000,
      y: -5000,
      width: 160,
      height: 96,
    },
  ]
  for (const m of marks) layer = addMark(layer, m)
  return layer
}
