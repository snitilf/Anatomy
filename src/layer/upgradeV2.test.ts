import { afterEach, describe, expect, it } from 'vitest'
import { placeCards } from '../layout/cards'
import { fingerprintTarget, fingerprintValue } from './fingerprint'
import { LAYER_LIMITS } from './model'
import { layerSchema } from './schema'
import { refundBoard } from '../test/testBoards'
import { provideConnectionLines, readLayer } from './upgrade'

const iso = '2026-01-01T00:00:00.000Z'
const board = refundBoard()
const [first] = board.relationships
if (!first) throw new Error('the board has no connection')
/** The first connection joins A and B. C and D are two other parts. */
const connection = first
const others = board.components.filter((c) => c.id !== connection.from && c.id !== connection.to)
const A = connection.from
const B = connection.to
const C = others[0]!.id
const D = others[1]!.id
const label = (id: string) => board.components.find((c) => c.id === id)!.label
const placed = placeCards(board, { positions: {}, sizes: {} })
const cardA = placed[A]!
const cardC = placed[C]!
const right = Math.max(...Object.values(placed).map((r) => r.x + r.width))

const mark = (name: string, rest: object) => ({ id: `mark-${name}`, createdAt: iso, ...rest })
const sticky = (name: string, x: number, y: number, text: string, note?: string) =>
  mark(name, { kind: 'sticky', x, y, width: 160, height: 120, text, ...(note === undefined ? {} : { note }) })
const link = (name: string, from: string, to: string, linkLabel: string) => ({ id: `link-${name}`, from, to, label: linkLabel, createdAt: iso })
const proposal = (name: string, partLabel: string, summary: string, x: number) => ({
  id: `part-${name}`,
  label: partLabel,
  summary,
  x,
  y: 2000,
  width: 240,
  height: 112,
  createdAt: iso,
})
const noteOn = (name: string, text: string, target: object) => ({
  id: `note-${name}`,
  kind: 'note' as const,
  text,
  target,
  targetFingerprint: 'abc',
  createdAt: iso,
  updatedAt: iso,
})

function oldLayer(over: Record<string, unknown> = {}) {
  return {
    format: 'anatomy-layer',
    schemaVersion: 2,
    boardId: board.id,
    positions: {},
    sizes: {},
    placed,
    notes: [],
    links: [],
    marks: [],
    proposals: [],
    reconnects: [],
    archive: [],
    answers: [],
    kept: [],
    ...over,
  }
}

function read(layer: unknown, against = board) {
  const result = readLayer(layer, against)
  if (!result.ok) throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '))
  return result
}

const noteBy = (layer: ReturnType<typeof read>['layer'], id: string) => layer.notes.find((n) => n.id === id)
const strokeBy = (layer: ReturnType<typeof read>['layer'], id: string) => {
  const found = layer.marks.find((m) => m.id === id)
  if (found?.kind !== 'stroke') throw new Error(`${id} is not a stroke`)
  return found
}

afterEach(() => provideConnectionLines(undefined))

describe('a version 2 layer becomes version 3', () => {
  const loop = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 40, y: 40 },
  ]
  const full = oldLayer({
    notes: [noteOn('mine01', 'As it was', { type: 'board' }), noteOn('onmine', 'Needs a cache', { type: 'component', id: 'part-limiter' })],
    links: [
      link('aaaaaa', A, B, 'sends a copy'),
      link('bbbbbb', 'part-limiter', C, 'guards'),
      link('cccccc', 'part-limiter', 'part-cache1', ''),
      link('dddddd', A, 'part-limiter', ''),
    ],
    marks: [
      mark('stroke1', { kind: 'stroke', points: loop, note: 'Check this' }),
      mark('ellips1', { kind: 'ellipse', x: 1, y: 2, width: 30, height: 20 }),
      mark('rect001', { kind: 'rect', x: cardC.x - 16, y: cardC.y - 16, width: cardC.width + 32, height: cardC.height + 32, note: 'Too much' }),
      mark('arrow01', { kind: 'arrow', from: { type: 'part', id: A }, to: { type: 'part', id: D } }),
      mark('arrow02', { kind: 'arrow', from: { type: 'point', x: -500, y: -500 }, to: { type: 'point', x: -400, y: -500 } }),
      mark('arrow03', { kind: 'arrow', from: { type: 'part', id: 'part-limiter' }, to: { type: 'point', x: 3000, y: 2000 }, note: 'From here' }),
      mark('text001', { kind: 'text', x: right + 400, y: -600, width: 200, height: 40, text: 'Start here' }),
      sticky('stick01', cardA.x + 8, cardA.y + 8, 'On one', 'and more'),
      sticky('stick02', right + 400, 900, ''),
      sticky('stick03', right + 400, 1200, '', 'Only a note'),
    ],
    proposals: [proposal('limiter', 'Rate limiter', 'Limits incoming requests', 0), proposal('cache1', 'Cache', '', 600)],
  })

  it('keeps pen and circle marks, redraws the other shapes, and turns the rest into notes with the same IDs', () => {
    const { layer, upgraded } = read(full)
    expect(layerSchema.safeParse(layer).success).toBe(true)
    expect(layer.schemaVersion).toBe(3)
    expect('links' in layer || 'proposals' in layer).toBe(false)
    expect(layer.marks.map((m) => `${m.id} ${m.kind}`)).toEqual([
      'mark-stroke1 stroke',
      'mark-ellips1 ellipse',
      'mark-rect001 stroke',
      'mark-arrow01 stroke',
      'mark-arrow02 stroke',
      'mark-arrow03 stroke',
    ])
    expect(layer.marks.slice(0, 2)).toEqual(full.marks.slice(0, 2))
    expect(upgraded).toEqual({ notes: 9, drawings: 4, left: 0 })
    expect(noteBy(layer, 'note-mine01')).toEqual(full.notes[0])
    for (const note of layer.notes) expect([note.id, note.createdAt]).toEqual([note.id, iso])
  })

  it('draws a rectangle and an arrow where they were, and keeps their words', () => {
    const { layer } = read(full)
    const rect = strokeBy(layer, 'mark-rect001')
    expect(rect.note).toBe('Too much')
    const box = { left: cardC.x - 16, top: cardC.y - 16, right: cardC.x + cardC.width + 16, bottom: cardC.y + cardC.height + 16 }
    for (const p of rect.points) {
      const offEdge = Math.min(Math.abs(p.x - box.left), Math.abs(p.x - box.right), Math.abs(p.y - box.top), Math.abs(p.y - box.bottom))
      expect(offEdge).toBeLessThanOrEqual(2)
    }
    expect(Math.min(...rect.points.map((p) => p.x))).toBeCloseTo(box.left, 0)
    expect(Math.max(...rect.points.map((p) => p.y))).toBeCloseTo(box.bottom, 0)
    expect(rect.points[0]).toEqual(rect.points.at(-1))

    const arrow = strokeBy(layer, 'mark-arrow01')
    expect(arrow.note).toBe(`Arrow from ${label(A)} to ${label(D)}.`)
    // Both ends stop at the edge of their card, as the arrow did.
    const onEdge = (p: { x: number; y: number }, r: typeof cardA) =>
      Math.min(Math.abs(p.x - r.x), Math.abs(p.x - r.x - r.width), Math.abs(p.y - r.y), Math.abs(p.y - r.y - r.height))
    expect(onEdge(arrow.points[0]!, cardA)).toBeLessThanOrEqual(0.5)
    expect(Math.min(...arrow.points.map((p) => onEdge(p, placed[D]!)))).toBeLessThanOrEqual(1.5)
    expect(strokeBy(layer, 'mark-arrow02').note).toBeUndefined()
    expect(strokeBy(layer, 'mark-arrow03').note).toBe('From here\nArrow from Rate limiter.')
  })

  it('puts the words of a text or sticky note on the part it lies on, else on the board', () => {
    const { layer } = read(full)
    expect(noteBy(layer, 'mark-text001')).toMatchObject({ kind: 'note', text: 'Start here', target: { type: 'board' } })
    expect(noteBy(layer, 'mark-stick01')).toMatchObject({ text: 'On one\n\nand more', target: { type: 'component', id: A } })
    expect(noteBy(layer, 'mark-stick01')!.targetFingerprint).toBe(fingerprintTarget(board, { type: 'component', id: A }))
    expect(noteBy(layer, 'mark-stick02')).toBeUndefined()
    expect(noteBy(layer, 'mark-stick03')).toMatchObject({ text: 'Only a note', target: { type: 'board' } })
  })

  it('puts a sticky note that lies across two parts on the one it covers most', () => {
    // C sits 20 to the right of A, far from every other card, and the note covers more of C than of A.
    const positions = { [A]: { x: 6000, y: 0 }, [C]: { x: 6000 + cardA.width + 20, y: 0 } }
    const { layer } = read(oldLayer({ positions, marks: [sticky('stick01', 6000 + cardA.width - 30, 0, 'Across two')] }))
    expect(noteBy(layer, 'mark-stick01')!.target).toEqual({ type: 'component', id: C })
  })

  it('turns own links and own parts into notes on parts that exist', () => {
    const { layer } = read(full)
    expect(noteBy(layer, 'link-aaaaaa')).toMatchObject({ text: `Link I added: ${label(A)} to ${label(B)}, sends a copy`, target: { type: 'component', id: A } })
    expect(noteBy(layer, 'link-bbbbbb')).toMatchObject({ text: `Link I added: Rate limiter to ${label(C)}, guards`, target: { type: 'component', id: C } })
    expect(noteBy(layer, 'link-cccccc')).toMatchObject({ text: 'Link I added: Rate limiter to Cache', target: { type: 'board' } })
    expect(noteBy(layer, 'part-limiter')).toMatchObject({ text: 'Part I added: Rate limiter. Limits incoming requests', target: { type: 'component', id: C } })
    expect(noteBy(layer, 'part-cache1')).toMatchObject({ text: 'Part I added: Cache.', target: { type: 'board' } })
    expect(noteBy(layer, 'note-onmine')).toMatchObject({ text: 'On the part I added, Rate limiter: Needs a cache', target: { type: 'component', id: C } })
  })

  it('reads the same way every time, and a saved result is not upgraded again', () => {
    const one = read(full)
    expect(read(structuredClone(full)).layer).toEqual(one.layer)
    expect(read(JSON.parse(JSON.stringify(one.layer)))).toEqual({ ok: true, layer: one.layer })
  })

  it('keeps what was sent, answered, and archived', () => {
    const sentAsIs = full.links[0]!
    const answer = { respondsTo: 'feedback-aaaaaa', status: 'answered' as const, text: 'Why?', changed: [] }
    const archived = (type: string, item: object) => ({ type, item, response: answer, archivedAt: iso })
    const { layer } = read(
      oldLayer({
        links: [sentAsIs, link('bbbbbb', B, C, 'later words')],
        answers: [{ id: 'link-aaaaaa', response: answer }],
        kept: ['link-aaaaaa'],
        sent: {
          feedbackId: 'feedback-aaaaaa',
          baseRevision: 1,
          at: iso,
          items: [
            { id: 'link-aaaaaa', fingerprint: fingerprintValue(sentAsIs) },
            { id: 'link-bbbbbb', fingerprint: 'before-an-edit' },
          ],
        },
        archive: [
          archived('link', link('eeeeee', A, C, 'old')),
          archived('proposal', proposal('oldone', 'Queue', 'Holds work', 0)),
          archived('mark', mark('oldrect', { kind: 'rect', x: 0, y: 0, width: 10, height: 10, note: 'here' })),
          archived('mark', sticky('oldstick', right + 400, 0, 'old words')),
          archived('mark', sticky('emptied', right + 400, 300, '')),
        ],
      }),
    )
    expect(layer.answers).toEqual([{ id: 'link-aaaaaa', response: answer }])
    expect(layer.kept).toEqual(['link-aaaaaa'])
    expect(layer.sent!.items).toEqual([
      { id: 'link-aaaaaa', fingerprint: fingerprintValue(noteBy(layer, 'link-aaaaaa')) },
      { id: 'link-bbbbbb', fingerprint: 'before-an-edit' },
    ])
    expect(layer.archive.map((e) => `${e.type} ${e.item.id}`)).toEqual([
      'note link-eeeeee',
      'note part-oldone',
      'mark mark-oldrect',
      'note mark-oldstick',
      'note mark-emptied',
    ])
    expect(layer.archive.map((e) => e.response)).toEqual(Array.from({ length: 5 }, () => answer))
  })

  describe('moved connection ends', () => {
    const second = board.relationships[1]!
    const move = (name: string, ends: { from?: string; to?: string }, relationshipId = connection.id) => ({
      id: `edit-${name}`,
      relationshipId,
      ...ends,
      createdAt: iso,
    })
    const onConnection = { type: 'relationship' as const, id: connection.id }

    it('turns an end moved to another part into a note on that connection, with the names of the parts', () => {
      const { layer, upgraded } = read(oldLayer({ reconnects: [move('aaaaaa', { to: C }), move('bbbbbb', { from: D }, second.id)] }))
      expect(layer).not.toHaveProperty('reconnects')
      expect(noteBy(layer, 'edit-aaaaaa')).toEqual({
        id: 'edit-aaaaaa',
        kind: 'note',
        text: `Move the end of this connection from ${label(B)} to ${label(C)}.`,
        target: onConnection,
        targetFingerprint: fingerprintTarget(board, onConnection),
        createdAt: iso,
        updatedAt: iso,
      })
      expect(noteBy(layer, 'edit-bbbbbb')!.text).toBe(`Move the start of this connection from ${label(second.from)} to ${label(D)}.`)
      expect(upgraded).toEqual({ notes: 2, drawings: 0, left: 0 })
    })

    it('says both ends in one note', () => {
      const { layer } = read(oldLayer({ reconnects: [move('aaaaaa', { from: C, to: D })] }))
      expect(layer.notes.map((n) => n.text)).toEqual([
        `Move the start of this connection from ${label(A)} to ${label(C)}, and its end from ${label(B)} to ${label(D)}.`,
      ])
    })

    it('names a part the user added', () => {
      const { layer } = read(oldLayer({ proposals: [proposal('limiter', 'Rate limiter', '', 0)], reconnects: [move('aaaaaa', { to: 'part-limiter' })] }))
      expect(noteBy(layer, 'edit-aaaaaa')).toMatchObject({ text: `Move the end of this connection from ${label(B)} to Rate limiter.`, target: onConnection })
    })

    it('keeps the move of a connection that left the board, on a note that needs a new target', () => {
      const gone = { ...board, relationships: board.relationships.filter((r) => r.id !== connection.id) }
      const { layer } = read(oldLayer({ reconnects: [move('aaaaaa', { to: C })] }), gone)
      expect(noteBy(layer, 'edit-aaaaaa')).toMatchObject({
        text: `Move the end of this connection to ${label(C)}.`,
        target: onConnection,
        targetFingerprint: 'gone',
      })
      // The board the user last reviewed still has the connection, so the old end can be named.
      const { layer: reviewed } = read(oldLayer({ reviewed: board, reconnects: [move('aaaaaa', { to: C })] }), gone)
      expect(noteBy(reviewed, 'edit-aaaaaa')!.text).toBe(`Move the end of this connection from ${label(B)} to ${label(C)}.`)
    })

    it('keeps the move to a part that left the board, and names it from the reviewed board when it can', () => {
      const without = {
        ...board,
        components: board.components.filter((c) => c.id !== C),
        relationships: board.relationships.filter((r) => r.from !== C && r.to !== C),
      }
      const { layer } = read(oldLayer({ reconnects: [move('aaaaaa', { to: C })] }), without)
      expect(noteBy(layer, 'edit-aaaaaa')).toMatchObject({ text: `Move the end of this connection from ${label(B)} to ${C}.`, target: onConnection })
      const { layer: reviewed } = read(oldLayer({ reviewed: board, reconnects: [move('aaaaaa', { to: C })] }), without)
      expect(noteBy(reviewed, 'edit-aaaaaa')!.text).toBe(`Move the end of this connection from ${label(B)} to ${label(C)}.`)
    })

    it('keeps what was sent and answered for a move, under the same ID', () => {
      const sentAsIs = move('aaaaaa', { to: C })
      const answer = { respondsTo: 'feedback-aaaaaa', status: 'answered' as const, text: 'Why?', changed: [] }
      const { layer } = read(
        oldLayer({
          reconnects: [sentAsIs, move('bbbbbb', { to: D }, second.id)],
          answers: [{ id: 'edit-aaaaaa', response: answer }],
          kept: ['edit-aaaaaa'],
          sent: {
            feedbackId: 'feedback-aaaaaa',
            baseRevision: 1,
            at: iso,
            items: [
              { id: 'edit-aaaaaa', fingerprint: fingerprintValue(sentAsIs) },
              { id: 'edit-bbbbbb', fingerprint: 'before-an-edit' },
            ],
          },
        }),
      )
      expect(layer.answers).toEqual([{ id: 'edit-aaaaaa', response: answer }])
      expect(layer.kept).toEqual(['edit-aaaaaa'])
      expect(layer.sent!.items).toEqual([
        { id: 'edit-aaaaaa', fingerprint: fingerprintValue(noteBy(layer, 'edit-aaaaaa')) },
        { id: 'edit-bbbbbb', fingerprint: 'before-an-edit' },
      ])
    })

    it('keeps an archived move with its answer', () => {
      const answer = { respondsTo: 'feedback-aaaaaa', status: 'adopted' as const, text: 'Moved.', changed: [connection.id] }
      // The board adopted the move, so the connection ends on C now and the old end is only on the reviewed board.
      const adopted = { ...board, relationships: board.relationships.map((r) => (r.id === connection.id ? { ...r, to: C } : r)) }
      const archive = [{ type: 'reconnect', item: move('aaaaaa', { to: C }), response: answer, archivedAt: iso }]
      const entry = (layer: ReturnType<typeof read>['layer']) => layer.archive.map((e) => [e.type, e.item.id, e.type === 'note' && e.item.text, e.response])
      expect(entry(read(oldLayer({ archive }), adopted).layer)).toEqual([['note', 'edit-aaaaaa', `Move the end of this connection to ${label(C)}.`, answer]])
      expect(entry(read(oldLayer({ archive, reviewed: board }), adopted).layer)).toEqual([
        ['note', 'edit-aaaaaa', `Move the end of this connection from ${label(B)} to ${label(C)}.`, answer],
      ])
    })

    it('never pushes out a note of the user, and leaves a move that does not fit for the copy of the old file', () => {
      const mine = Array.from({ length: LAYER_LIMITS.notes }, (_, i) => noteOn(`n${String(i).padStart(5, '0')}`, 'x', { type: 'board' }))
      const moved = move('aaaaaa', { to: C })
      const sentItems = [{ id: moved.id, fingerprint: fingerprintValue(moved) }]
      const { layer, upgraded } = read(
        oldLayer({ notes: mine, reconnects: [moved], sent: { feedbackId: 'feedback-aaaaaa', baseRevision: 1, at: iso, items: sentItems } }),
      )
      expect(layer.notes).toEqual(mine)
      expect(upgraded).toEqual({ notes: 0, drawings: 0, left: 1 })
      expect(layer.sent!.items).toEqual([])
    })

    it('ends an arrow on a moved connection where the map drew the line', () => {
      const arrow = mark('arrow01', { kind: 'arrow', from: { type: 'point', x: -900, y: -900 }, to: { type: 'relationship', id: connection.id, t: 1 } })
      const { layer } = read(oldLayer({ marks: [arrow], reconnects: [move('aaaaaa', { to: C })] }))
      const points = strokeBy(layer, 'mark-arrow01').points
      const off = (r: typeof cardA) =>
        Math.min(...points.map((p) => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.width), Math.max(r.y - p.y, 0, p.y - r.y - r.height))))
      expect(off(placed[C]!)).toBeLessThanOrEqual(1.5)
      expect(off(placed[B]!)).toBeGreaterThan(1.5)
    })
  })

  it('ends an arrow on the line the map draws for a connection, and names it', () => {
    provideConnectionLines(
      () =>
        new Map([
          [
            connection.id,
            [
              { x: 5000, y: 0 },
              { x: 5000, y: 200 },
            ],
          ],
        ]),
    )
    const { layer } = read(
      oldLayer({
        marks: [mark('arrow01', { kind: 'arrow', from: { type: 'point', x: 4000, y: 100 }, to: { type: 'relationship', id: connection.id, t: 0.5 } })],
      }),
    )
    const arrow = strokeBy(layer, 'mark-arrow01')
    expect(arrow.points[0]).toEqual({ x: 4000, y: 100 })
    expect(Math.max(...arrow.points.map((p) => p.x))).toBeCloseTo(5001, 0)
    expect(arrow.note).toBe(`Arrow to the connection from ${label(A)} to ${label(B)}.`)
  })

  it('keeps the words of an arrow whose part is gone, though it cannot be drawn', () => {
    const { layer, upgraded } = read(
      oldLayer({
        marks: [mark('arrow01', { kind: 'arrow', from: { type: 'part', id: A }, to: { type: 'part', id: 'left-the-board' }, note: 'Still this' })],
      }),
    )
    expect(layer.marks).toEqual([])
    expect(noteBy(layer, 'mark-arrow01')).toMatchObject({ text: `Still this\nArrow from ${label(A)} to left-the-board.`, target: { type: 'board' } })
    expect(upgraded).toEqual({ notes: 1, drawings: 0, left: 0 })
  })

  it('splits words that do not fit in one note, and counts what does not fit in the layer', () => {
    const long = 'word '.repeat(399).trim()
    const split = read(oldLayer({ marks: [sticky('stick01', right + 400, 0, long, long)] })).layer
    expect(split.notes.map((n) => n.id)).toEqual(['mark-stick01', 'mark-stick01x2'])
    expect(split.notes.every((n) => n.text.length <= LAYER_LIMITS.noteText)).toBe(true)
    expect(
      split.notes
        .map((n) => n.text)
        .join(' ')
        .split(/\s+/),
    ).toHaveLength(798)

    const mine = Array.from({ length: LAYER_LIMITS.notes - 1 }, (_, i) => noteOn(`n${String(i).padStart(5, '0')}`, 'x', { type: 'board' }))
    const links = [link('aaaaaa', A, B, ''), link('bbbbbb', B, C, ''), link('cccccc', C, D, '')]
    const sentItems = links.map((l) => ({ id: l.id, fingerprint: fingerprintValue(l) }))
    const { layer, upgraded } = read(oldLayer({ notes: mine, links, sent: { feedbackId: 'feedback-aaaaaa', baseRevision: 1, at: iso, items: sentItems } }))
    expect(layer.notes).toHaveLength(LAYER_LIMITS.notes)
    expect(layer.notes.slice(0, -1)).toEqual(mine)
    expect(upgraded).toEqual({ notes: 1, drawings: 0, left: 2 })
    // What did not fit was not deleted by the user, so the next send must not say that it was.
    expect(layer.sent!.items.map((s) => s.id)).toEqual(['link-aaaaaa'])
  })

  it('draws a very large rectangle within the point limit', () => {
    const { layer } = read(oldLayer({ marks: [mark('rect001', { kind: 'rect', x: -40000, y: -40000, width: 80000, height: 80000 })] }))
    expect(strokeBy(layer, 'mark-rect001').points.length).toBeLessThanOrEqual(LAYER_LIMITS.strokePoints)
  })

  it('upgrades the layer of another board without reading this board into it', () => {
    const { layer } = read(oldLayer({ boardId: 'another', links: [link('aaaaaa', A, B, '')] }))
    expect(noteBy(layer, 'link-aaaaaa')).toMatchObject({ text: `Link I added: ${A} to ${B}`, target: { type: 'component', id: A } })
  })

  it('reads a version 2 layer that a tool added a field to', () => {
    const result = read({ ...oldLayer(), somethingNew: 1 })
    expect(result.ok && result.dropped).toEqual(['somethingNew'])
  })

  it('refuses a broken version 2 layer with the path of the problem', () => {
    const result = readLayer(oldLayer({ links: [{ id: 'nope' }] }), board)
    expect(!result.ok && result.errors[0]!.path).toMatch(/^links\[0\]/)
  })
})
