import type { Board } from '../board/schema'
import type { Point } from '../layout/geometry'
import { addLink, addMark, addNote, addProposal, moveCards, reconnect } from '../layer/edits'
import { emptyLayer, type Layer, type Mark } from '../layer/model'
import { pointAlong } from '../whiteboard/nearLine'
import { must } from '../util/must.ts'
import { mapSceneOf } from './build'

const at = new Date('2026-05-01T10:00:00.000Z')
const iso = at.toISOString()

/**
 * A layer with every kind of thing the user can add: notes on the board, a part and a connection, drawings that circle,
 * cross and follow parts and lines, arrows with each kind of end, a sticky and a text, a new part with a link, a link
 * between two parts, a moved end, and one card moved. Marks sit where the solved map draws the cards and lines.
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
      id: 'mark-box001',
      createdAt: iso,
      kind: 'rect',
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
      id: 'mark-arrw01',
      createdAt: iso,
      kind: 'arrow',
      from: { type: 'point', x: rb.x + 5, y: rb.y + 5 },
      to: { type: 'relationship', id: rel.id, t: 0.4 },
    },
    {
      id: 'mark-arrw02',
      createdAt: iso,
      kind: 'arrow',
      from: { type: 'part', id: c.id },
      to: { type: 'point', x: -4000, y: -4000 },
    },
    {
      id: 'mark-arrw03',
      createdAt: iso,
      kind: 'arrow',
      from: { type: 'point', x: on(other.id, 0.25).x, y: on(other.id, 0.25).y },
      to: { type: 'point', x: rc.x + 3, y: rc.y + 3 },
    },
    {
      id: 'mark-arrw04',
      createdAt: iso,
      kind: 'arrow',
      note: 'Nothing here.',
      from: { type: 'point', x: -4000, y: -4000 },
      to: { type: 'point', x: -3900, y: -4000 },
    },
    {
      id: 'mark-stky01',
      createdAt: iso,
      kind: 'sticky',
      x: rc.x + 10,
      y: rc.y + 10,
      width: 120,
      height: 90,
      text: 'Check this.',
    },
    {
      id: 'mark-text01',
      createdAt: iso,
      kind: 'text',
      x: rb.x - 5,
      y: rb.y - 5,
      width: 80,
      height: 24,
      text: 'Here',
    },
  ]
  for (const m of marks) layer = addMark(layer, m)

  layer = addProposal(layer, {
    id: 'part-audit1',
    label: 'Audit log',
    summary: 'Keeps every send.',
    x: rb.x + rb.width + 12,
    y: rb.y,
    width: 260,
    height: 150,
    createdAt: iso,
  })
  const moved = reconnect(layer, board, { relationshipId: rel.id, end: 'to', part: 'part-audit1' }, at, 'edit-moved1')
  if (!moved.ok) throw new Error('reconnect')
  const linked = addLink(moved.layer, board, { from: c.id, to: 'part-audit1', label: 'writes' }, at, 'link-aaaaa1')
  if (!linked.ok) throw new Error('link')
  const second = addLink(linked.layer, board, { from: a.id, to: c.id, label: 'should call' }, at, 'link-aaaaa2')
  if (!second.ok) throw new Error('link')
  return second.layer
}
