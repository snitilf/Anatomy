import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { placeCards } from '../layout/cards'
import { addMark, addNote, archiveItems, deleteNote, editNote, recordSent } from '../layer/edits'
import { arrowAt, boxesOf } from '../layer/arrow'
import { emptyLayer, type Layer, type Mark } from '../layer/model'
import { settleArrows } from '../layer/places'
import { allBoards, refundBoard } from '../test/testBoards'
import { provideConnectionLines, readLayer } from '../layer/upgrade'
import { pointAlong, type Point, type Rect } from '../layout/geometry'
import { buildFeedback, connectionLines, describeMarkFor, mapSceneOf, previewFeedback, unsentCount } from './build'

const t0 = new Date('2026-05-01T10:00:00.000Z')
const iso = t0.toISOString()
const build = (board: Board, layer: Layer, id = 'feedback-aaaaaa') => buildFeedback(board, layer, { id, now: t0 })

const rects = (board: Board, layer: Layer = emptyLayer(board.id)) => placeCards(board, layer)
/** The distance from a point to a line, measured over every segment, with no shortcut. */
const distanceTo = (line: readonly Point[], p: Point) =>
  line.slice(1).reduce(
    (best, b, i) => {
      const a = line[i]!
      const [dx, dy] = [b.x - a.x, b.y - a.y]
      const s = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      return Math.min(best, Math.hypot(p.x - a.x - dx * s, p.y - a.y - dy * s))
    },
    line[0] ? Math.hypot(p.x - line[0].x, p.y - line[0].y) : Infinity,
  )
const ring = (r: Rect, by = 20): Mark => ({
  id: 'mark-ring01',
  createdAt: iso,
  kind: 'ellipse',
  x: r.x - by,
  y: r.y - by,
  width: r.width + by * 2,
  height: r.height + by * 2,
})

describe('buildFeedback', () => {
  it('writes the header and every kind of item in board terms, on every board', () => {
    for (const board of allBoards()) {
      const [a] = board.components
      const r = rects(board)
      let layer = emptyLayer(board.id)
      layer = addNote(layer, board, { kind: 'question', text: 'Why two?', target: { type: 'component', id: a!.id } }, t0, 'note-aaaaaa')
      layer = addMark(layer, ring(r[a!.id]!))
      const { feedback, skipped } = build(board, layer)
      expect(feedback).toMatchObject({
        format: 'anatomy-feedback',
        schemaVersion: 1,
        id: 'feedback-aaaaaa',
        boardId: board.id,
        baseRevision: board.revision,
        createdAt: iso,
        withdrawn: [],
      })
      expect(skipped).toEqual([])
      expect(feedback.items).toContainEqual({
        id: 'note-aaaaaa',
        type: 'question',
        text: 'Why two?',
        about: { type: 'component', id: a!.id, label: a!.label },
        snapshot: { type: 'component', label: a!.label, summary: a!.summary },
      })
      const shape = feedback.items.find((i) => i.id === 'mark-ring01')
      expect(shape?.type === 'shape' && shape.encloses.map((x) => x.id)).toContain(a!.id)
    }
  })

  it('resolves a closed hand-drawn loop to what it encloses, and an open stroke to what it touches', () => {
    const board = refundBoard()
    const [a, b] = board.components
    const box = rects(board)[a!.id]!
    const loop: Mark = {
      id: 'mark-loop01',
      createdAt: iso,
      kind: 'stroke',
      points: [
        { x: box.x - 30, y: box.y - 30 },
        { x: box.x + box.width + 30, y: box.y - 30 },
        { x: box.x + box.width + 30, y: box.y + box.height + 30 },
        { x: box.x - 30, y: box.y + box.height + 30 },
        { x: box.x - 25, y: box.y - 10 },
      ],
    }
    const under: Mark = {
      id: 'mark-line01',
      createdAt: iso,
      kind: 'stroke',
      points: [
        { x: box.x, y: box.y + box.height - 4 },
        { x: box.x + box.width, y: box.y + box.height - 4 },
      ],
    }
    const layer = addMark(addMark(emptyLayer(board.id), loop), under)
    const items = build(board, layer).feedback.items
    const drawn = items.find((i) => i.id === 'mark-loop01')
    expect(drawn?.type === 'drawing' && drawn.encloses.map((x) => x.id)).toEqual([a!.id])
    const line = items.find((i) => i.id === 'mark-line01')
    expect(line?.type === 'drawing' && line.encloses).toEqual([])
    expect(line?.type === 'drawing' && line.touches.map((x) => x.id)).toContain(a!.id)
    expect(line?.type === 'drawing' && line.touches.map((x) => x.id)).not.toContain(b!.id)
  })

  it('uses the size the user gave a card', () => {
    const board = refundBoard()
    const a = board.components[0]!
    const layer = { ...emptyLayer(board.id), sizes: { [a.id]: { width: 480, height: 320 } } }
    const r = rects(board, layer)[a.id]!
    // A short stroke inside the grown card, outside the default size.
    const stroke: Mark = {
      id: 'mark-short1',
      createdAt: iso,
      kind: 'stroke',
      points: [
        { x: r.x + 390, y: r.y + 280 },
        { x: r.x + 410, y: r.y + 280 },
      ],
    }
    const item = build(board, addMark(layer, stroke)).feedback.items[0]
    expect(item?.type === 'drawing' && item.touches).toContainEqual({ type: 'component', id: a.id, label: a.label })
  })

  it('skips marks that say nothing, and sends them once they have a note', () => {
    const board = refundBoard()
    const nowhere: Mark = { id: 'mark-empty1', createdAt: iso, kind: 'ellipse', x: -9000, y: -9000, width: 20, height: 20 }
    const free: Mark = {
      id: 'mark-free01',
      createdAt: iso,
      kind: 'stroke',
      points: [
        { x: -9000, y: -9000 },
        { x: -8000, y: -9000 },
      ],
    }
    const layer = addMark(addMark(emptyLayer(board.id), nowhere), free)
    const draft = build(board, layer)
    expect(draft.feedback.items).toEqual([])
    expect(draft.skipped).toEqual([
      { id: 'mark-empty1', reason: 'touches-nothing' },
      { id: 'mark-free01', reason: 'touches-nothing' },
    ])
    const noted = addMark(emptyLayer(board.id), { ...nowhere, note: 'A queue goes here' })
    expect(build(board, noted).feedback.items).toEqual([
      { id: 'mark-empty1', type: 'shape', shape: 'ellipse', note: 'A queue goes here', encloses: [], touches: [] },
    ])
  })

  describe('an arrow', () => {
    const board = refundBoard()
    const boxes = boxesOf(board, rects(board))
    const middle = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    const [a, b] = [board.components[0]!, board.components[1]!]
    const group = board.groups[0]!
    const ref = (c: typeof a) => ({ type: 'component', id: c.id, label: c.label })
    const nowhere = { x: -9000, y: -9000 }
    const between = (from: Point, to: Point, note?: string): Mark => ({
      id: 'mark-arrow1',
      createdAt: iso,
      kind: 'arrow',
      ...arrowAt(from, to, boxes, 12),
      ...(note ? { note } : {}),
    })
    const of = (mark: Mark, on = board) => build(on, { ...emptyLayer(board.id), marks: [mark] })
    const [atA, atB] = [middle(boxes.component[a.id]!), middle(boxes.component[b.id]!)]

    it('with both ends on parts is sent with no words', () => {
      const draft = of(between(atA, atB))
      expect(draft.skipped).toEqual([])
      expect(draft.feedback.items).toEqual([{ id: 'mark-arrow1', type: 'arrow', from: ref(a), to: ref(b) }])
    })

    it('says its note, a group, and an end that is on nothing by its absence', () => {
      const box = boxes.group[group.id]!
      expect(of(between(nowhere, { x: box.x + 2, y: box.y + 2 }, 'A cache goes here')).feedback.items).toEqual([
        { id: 'mark-arrow1', type: 'arrow', note: 'A cache goes here', to: { type: 'group', id: group.id, label: group.label } },
      ])
    })

    it('with no words and an end that is missing waits, and says which', () => {
      const reason = (from: Point, to: Point) => of(between(from, to)).skipped[0]?.reason
      expect(reason(atA, nowhere)).toBe('no-end')
      expect(reason(nowhere, atA)).toBe('no-start')
      expect(reason(nowhere, { x: -8000, y: -9000 })).toBe('no-ends')
      expect(reason(atA, { x: atA.x + 40, y: atA.y })).toBe('one-part')
    })

    it('to a part that left the board says that it is missing', () => {
      const without = { ...board, components: board.components.filter((c) => c.id !== b.id), relationships: [], scenarios: [] }
      expect(of(between(atA, atB), without).skipped).toEqual([{ id: 'mark-arrow1', reason: 'end-gone' }])
      expect(of(between(atA, atB, 'Join these'), without).feedback.items).toEqual([
        { id: 'mark-arrow1', type: 'arrow', note: 'Join these', from: ref(a), to: { type: 'missing', id: b.id } },
      ])
    })

    it('is not new again after a part under it moved', () => {
      const layer = { ...emptyLayer(board.id), marks: [between(atA, atB)] }
      const sent = { ...layer, sent: build(board, layer).sent }
      const moved = settleArrows({ ...sent, positions: { [b.id]: { x: 4000, y: 4000 } } }, board)
      expect(moved.marks).not.toEqual(layer.marks)
      expect(build(board, moved).fresh).toEqual([])
    })
  })

  it('previews the same draft as a build with the stand-in id and time', () => {
    const board = refundBoard()
    const nowhere: Mark = { id: 'mark-empty1', createdAt: iso, kind: 'ellipse', x: -9000, y: -9000, width: 20, height: 20 }
    const layer = addMark(emptyLayer(board.id), nowhere)
    const draft = previewFeedback(board, layer)
    expect(draft.skipped).toEqual([{ id: 'mark-empty1', reason: 'touches-nothing' }])
    expect(unsentCount(draft)).toBe(0)
  })

  it('draws the arrow of an older layer to the line the map draws', () => {
    const board = refundBoard()
    const rel = board.relationships[0]!
    const tip = pointAlong(mapSceneOf(board, emptyLayer(board.id)).lines.get(rel.id)!, 0.75)!
    const arrow = {
      id: 'mark-arrow1',
      createdAt: iso,
      kind: 'arrow',
      from: { type: 'point', x: -5000, y: -5000 },
      to: { type: 'relationship', id: rel.id, t: 0.75 },
    }
    provideConnectionLines(connectionLines)
    const read = readLayer({ ...emptyLayer(board.id), schemaVersion: 2, links: [], proposals: [], reconnects: [], marks: [arrow] }, board)
    provideConnectionLines(undefined)
    const drawn = read.ok ? read.layer.marks[0] : undefined
    if (drawn?.kind !== 'stroke') throw new Error('the arrow is not a stroke')
    // The head of the pen arrow sits one pixel past the end it had.
    expect(drawn.points.some((p) => Math.hypot(p.x - tip.x, p.y - tip.y) < 1.1)).toBe(true)
  })

  it('reads marks against the lines the map draws, when the map passes them', () => {
    const board = refundBoard()
    const layer = emptyLayer(board.id)
    const scene = mapSceneOf(board, layer)
    const rel = board.relationships[0]!
    // A line drawn far from both cards, as if the map had routed it there.
    const away = [
      { x: -5000, y: -5000 },
      { x: -4000, y: -5000 },
    ]
    const lines = new Map(scene.lines)
    lines.set(rel.id, away)
    const stroke: Mark = {
      id: 'mark-cross1',
      createdAt: iso,
      kind: 'stroke',
      points: [
        { x: -4500, y: -5050 },
        { x: -4500, y: -4950 },
      ],
    }
    const marked = addMark(layer, stroke)
    expect(build(board, marked).skipped).toEqual([{ id: 'mark-cross1', reason: 'touches-nothing' }])
    const item = buildFeedback(board, marked, { id: 'feedback-aaaaaa', now: t0, scene: { rects: scene.rects, lines } }).feedback.items[0]
    expect(item?.type === 'drawing' && item.touches.map((x) => x.id)).toEqual([rel.id])
  })

  it('matches the unfiltered connection predicate for outlines', () => {
    const board = refundBoard()
    const layer = emptyLayer(board.id)
    const rel = board.relationships[0]!
    const ref = { type: 'relationship' as const, id: rel.id, label: rel.label, from: rel.from, to: rel.to }
    const straight = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]
    const bent = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]
    const stroke = (points: Point[]): Extract<Mark, { kind: 'stroke' }> => ({ id: 'mark-test01', createdAt: iso, kind: 'stroke', points, note: 'test' })
    const shape = (x: number, y: number): Extract<Mark, { kind: 'ellipse' }> => ({
      id: 'mark-test01',
      createdAt: iso,
      kind: 'ellipse',
      x,
      y,
      width: 200,
      height: 200,
      note: 'test',
    })
    const cases = [
      { name: 'below reach', mark: stroke([{ x: 50, y: 7.99 }]), line: straight, touched: true, enclosed: false },
      { name: 'at reach', mark: stroke([{ x: 50, y: 8 }]), line: straight, touched: true, enclosed: false },
      { name: 'above reach', mark: stroke([{ x: 50, y: 8.01 }]), line: straight, touched: false, enclosed: false },
      { name: 'bent connection', mark: stroke([{ x: 108, y: 50 }]), line: bent, touched: true, enclosed: false },
      { name: 'one-point connection', mark: stroke([{ x: 8, y: 0 }]), line: [{ x: 0, y: 0 }], touched: true, enclosed: false },
      { name: 'empty stroke', mark: stroke([]), line: straight, touched: false, enclosed: false },
      { name: 'ellipse encloses', mark: shape(-50, -100), line: straight, touched: false, enclosed: true },
      { name: 'far shape', mark: shape(1000, 1000), line: bent, touched: false, enclosed: false },
    ]
    for (const { name, mark, line, touched, enclosed } of cases) {
      const path: Point[] =
        mark.kind === 'stroke'
          ? mark.points
          : Array.from({ length: 48 }, (_, i) => ({
              x: mark.x + mark.width / 2 + (Math.cos((i * Math.PI) / 24) * mark.width) / 2,
              y: mark.y + mark.height / 2 + (Math.sin((i * Math.PI) / 24) * mark.height) / 2,
            }))
      const closed = mark.kind !== 'stroke'
      const corners = closed ? [...path, path[0]!] : path
      const samples = corners.flatMap((p, i) => {
        const q = corners[i + 1]
        if (!q) return [p]
        const steps = Math.floor(Math.hypot(q.x - p.x, q.y - p.y) / 6)
        return [
          p,
          ...Array.from({ length: Math.max(0, steps - 1) }, (_, j) => ({ x: p.x + ((q.x - p.x) * (j + 1)) / steps, y: p.y + ((q.y - p.y) * (j + 1)) / steps })),
        ]
      })
      const middle = pointAlong(line, 0.5)!
      let inside = false
      for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
        const a = path[i]!,
          b = path[j]!
        if (a.y > middle.y !== b.y > middle.y && middle.x < ((b.x - a.x) * (middle.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
      }
      const referenceEncloses = closed && inside ? [ref] : []
      const referenceTouches = referenceEncloses.length === 0 && samples.some((p) => distanceTo(line, p) <= 8) ? [ref] : []
      expect(referenceTouches.length > 0, name).toBe(touched)
      expect(referenceEncloses.length > 0, name).toBe(enclosed)
      const scene = { rects: {}, lines: new Map([[rel.id, line]]) }
      const item = describeMarkFor(board, layer, mark, scene)
      expect(
        typeof item !== 'string' && (item.type === 'drawing' || item.type === 'shape') && { touches: item.touches, encloses: item.encloses },
        name,
      ).toEqual({
        touches: referenceTouches,
        encloses: referenceEncloses,
      })
    }
  })

  it('sends what is new or changed, sends again what has no answer yet, and lists what was withdrawn', () => {
    const board = refundBoard()
    let layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'One', target: { type: 'board' } }, t0, 'note-aaaaaa')
    layer = addNote(layer, board, { kind: 'note', text: 'Two', target: { type: 'board' } }, t0, 'note-bbbbbb')
    const first = build(board, layer)
    expect(first.feedback.items.map((i) => i.id)).toEqual(['note-aaaaaa', 'note-bbbbbb'])
    expect(first.fresh).toEqual(['note-aaaaaa', 'note-bbbbbb'])
    expect(unsentCount(first)).toBe(2)
    layer = recordSent(layer, first.sent)

    // Nothing new, but nothing answered: a second send still carries both, so the agent never loses them.
    const repeat = build(board, layer, 'feedback-bbbbbb')
    expect(repeat.feedback.items.map((i) => i.id)).toEqual(['note-aaaaaa', 'note-bbbbbb'])
    expect(repeat.again).toEqual(['note-aaaaaa', 'note-bbbbbb'])
    expect(unsentCount(repeat)).toBe(0)

    layer = editNote(layer, 'note-aaaaaa', 'One, edited', new Date('2026-05-02T00:00:00.000Z'))
    layer = deleteNote(layer, 'note-bbbbbb')
    layer = addNote(layer, board, { kind: 'question', text: 'Three?', target: { type: 'board' } }, t0, 'note-cccccc')
    const second = build(board, layer, 'feedback-bbbbbb')
    expect(second.feedback.items.map((i) => i.id)).toEqual(['note-aaaaaa', 'note-cccccc'])
    expect(second.feedback.withdrawn).toEqual(['note-bbbbbb'])
    expect(unsentCount(second)).toBe(3)
    expect(second.sent.items.map((i) => i.id)).toEqual(['note-aaaaaa', 'note-cccccc'])
    layer = recordSent(layer, second.sent)

    // An answered item stays home until the user changes it.
    const answered = {
      ...layer,
      answers: [{ id: 'note-aaaaaa', response: { respondsTo: 'feedback-bbbbbb', status: 'answered' as const, text: 'Yes.', changed: [] } }],
    }
    expect(build(board, answered, 'feedback-cccccc').feedback.items.map((i) => i.id)).toEqual(['note-cccccc'])
    const edited = editNote(answered, 'note-aaaaaa', 'One, again', new Date('2026-05-03T00:00:00.000Z'))
    expect(build(board, edited, 'feedback-cccccc').fresh).toEqual(['note-aaaaaa'])

    // An item the agent resolved is archived, not withdrawn.
    layer = archiveItems(layer, [{ id: 'note-cccccc', response: { respondsTo: 'feedback-bbbbbb', status: 'answered', text: 'Because.', changed: [] } }], t0)
    expect(build(board, layer, 'feedback-cccccc').feedback.withdrawn).toEqual([])
  })

  it('flags a note whose part changed or left the board', () => {
    const board = refundBoard()
    const [a, b] = board.components
    let layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'x', target: { type: 'component', id: a!.id } }, t0, 'note-aaaaaa')
    layer = addNote(layer, board, { kind: 'note', text: 'y', target: { type: 'component', id: b!.id } }, t0, 'note-bbbbbb')
    const next = structuredClone(board)
    next.components[0]!.summary = 'Changed.'
    next.components = next.components.filter((c) => c.id !== b!.id)
    next.relationships = next.relationships.filter((r) => r.from !== b!.id && r.to !== b!.id)
    const items = build(next, layer).feedback.items
    expect(items[0]).toMatchObject({ status: 'possibly-outdated' })
    expect(items[1]).toMatchObject({ about: { type: 'missing', id: b!.id }, status: 'needs-relinking' })
  })
})

describe('a note on a box', () => {
  const board = refundBoard()
  const group = board.groups[0]!
  const target = { type: 'group' as const, id: group.id, board: '' }
  const layer = addNote(emptyLayer(board.id), board, { kind: 'question', text: 'Why one box?', target }, t0, 'note-box001')
  const about = { type: 'group', id: group.id, label: group.label }
  const snapshot = { type: 'group', label: group.label, description: group.description }

  it('says that it is about the box, by name and ID, and what the box said', () => {
    expect(build(board, layer).feedback.items).toEqual([{ id: 'note-box001', type: 'question', text: 'Why one box?', about, snapshot }])
  })

  it('says that the box changed, or left the board', () => {
    const renamed = { ...board, groups: board.groups.map((g) => (g.id === group.id ? { ...g, label: 'Renamed' } : g)) }
    expect(build(renamed, layer).feedback.items[0]).toMatchObject({ about: { ...about, label: 'Renamed' }, status: 'possibly-outdated' })
    const without = { ...board, groups: board.groups.filter((g) => g.id !== group.id) }
    const item = build(without, layer).feedback.items[0]!
    expect(item).toMatchObject({ about: { type: 'missing', id: group.id }, status: 'needs-relinking' })
    expect(item).not.toHaveProperty('snapshot')
  })
})
