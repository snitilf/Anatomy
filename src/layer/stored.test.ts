import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { placeCards } from '../layout/cards'
import { refundBoard } from '../test/testBoards'
import { roundPoint } from './arrow'
import { fingerprintItem } from './fingerprint'
import { mergeLayers } from './merge'
import { emptyLayer, type Arrow, type Layer } from './model'
import { tidyLayout } from './places'
import { serializeLayer, storedLayer } from './stored'
import { readLayer } from './upgrade'

const board = refundBoard()
const AT = '2026-01-01T00:00:00.000Z'
const placed = placeCards(board, { positions: {}, sizes: {} })
const [first, second] = [board.components[0]!, board.components[1]!]
const end = (id: string) => {
  const r = placed[id]!
  return { x: r.x, y: r.y + r.height / 2, on: { type: 'component' as const, id, at: { x: 0, y: 0.5 } } }
}
const arrow: Arrow = { id: 'mark-arrow0001', createdAt: AT, kind: 'arrow', note: 'Goes here', from: end(first.id), to: end(second.id) }
const free: Arrow = { id: 'mark-arrow0002', createdAt: AT, kind: 'arrow', from: { x: -900, y: -900 }, to: { x: -700, y: -820 } }
const note = {
  id: 'note-aaaaaaaa',
  kind: 'note' as const,
  text: 'Precious',
  target: { type: 'board' as const },
  targetFingerprint: 'f',
  createdAt: AT,
  updatedAt: AT,
}
const layer: Layer = { ...emptyLayer(board.id), placed, notes: [note], marks: [arrow, free] }

const read = (text: string): Layer => {
  const result = readLayer(JSON.parse(text), board)
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.layer
}

/**
 * The marks as the versions before the arrow read them, frozen: a mark of another kind, or with another field, made them refuse
 * the whole file, and with it every note. Never bring this up to date.
 */
const base = { id: z.string().regex(/^mark-[a-z0-9]{6,32}$/), createdAt: z.iso.datetime(), note: z.string().min(1).max(2000).optional() }
const coordinate = z.number().finite().min(-100_000).max(100_000)
const olderMark = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base,
    kind: z.literal('stroke'),
    points: z
      .array(z.strictObject({ x: coordinate, y: coordinate }))
      .min(1)
      .max(2000),
  }),
  z.strictObject({ ...base, kind: z.literal('ellipse'), x: coordinate, y: coordinate, width: z.number().min(0), height: z.number().min(0) }),
])

/** An older Anatomy reads the file and saves it: it leaves out the fields that it does not know. */
function throughOlder(text: string): string {
  const { arrows: _unknown, ...rest } = JSON.parse(text) as Record<string, unknown>
  return JSON.stringify(rest)
}

describe('the file of a layer with an arrow', () => {
  it('holds each arrow as a line of the pen that an older Anatomy reads, and its ends beside the marks', () => {
    const file = JSON.parse(serializeLayer(layer)) as { marks: unknown[]; arrows: Record<string, unknown> }
    for (const m of file.marks) expect(olderMark.safeParse(m).error).toBeUndefined()
    expect(file.arrows).toEqual({ [arrow.id]: { from: arrow.from.on, to: arrow.to.on }, [free.id]: {} })
  })

  it('has no new field while the user has no arrow', () => {
    expect(storedLayer({ ...layer, marks: [] })).not.toHaveProperty('arrows')
  })

  it('reads back as it was, on the map and in the archive', () => {
    expect(read(serializeLayer(layer))).toEqual(layer)
    const response = { respondsTo: 'feedback-aaaaaa', status: 'adopted' as const, text: 'Done', changed: [] }
    const archived: Layer = { ...layer, marks: [], archive: [{ type: 'mark', item: arrow, response, archivedAt: AT }] }
    expect(read(serializeLayer(archived))).toEqual(archived)
  })

  it('says the same after a reload when Tidy layout carried a free arrow along with a card, so a sent one stays sent', () => {
    const r = placed[first.id]!
    for (let n = 0; n < 40; n++) {
      const at = { x: r.x + 33.3 + n * 7.7, y: r.y + 41.1 + n * 3.3 }
      const over: Arrow = {
        ...free,
        from: roundPoint({ x: at.x - 12.3, y: at.y - 20.1 }),
        to: roundPoint({ x: at.x + r.width + 15.7, y: at.y + r.height + 9.9 }),
      }
      const tidied = tidyLayout({ ...layer, positions: { [first.id]: at }, marks: [over] }, board)
      expect(tidied.marks[0]).not.toEqual(over)
      expect(fingerprintItem(read(serializeLayer(tidied)).marks[0]!)).toBe(fingerprintItem(tidied.marks[0]!))
    }
  })

  it('comes back as an arrow with its ends after an older Anatomy saved the file', () => {
    const back = read(throughOlder(serializeLayer(layer)))
    expect(back.notes).toEqual(layer.notes)
    expect(back.marks.map((m) => m.kind)).toEqual(['arrow', 'arrow'])
    expect(back.marks[0]).toMatchObject({
      note: 'Goes here',
      from: { on: { type: 'component', id: first.id } },
      to: { on: { type: 'component', id: second.id } },
    })
    expect(back.marks[1]).toEqual(free)
  })

  it('stays an arrow when an older window saves over the one that made it', () => {
    const theirs = read(throughOlder(serializeLayer({ ...layer, notes: [note, { ...note, id: 'note-bbbbbbbb', text: 'From the older window' }] })))
    const merged = mergeLayers(layer, layer, theirs)
    if (!merged.ok) throw new Error(merged.reason)
    expect(merged.layer.notes).toHaveLength(2)
    expect(merged.layer.marks).toHaveLength(2)
    expect(merged.layer.marks[0]).toMatchObject({ kind: 'arrow', from: { on: { id: first.id } }, to: { on: { id: second.id } } })
  })

  it('leaves a line of the pen a line of the pen', () => {
    const line = { id: 'mark-line000001', createdAt: AT, kind: 'stroke' as const, points: [0, 1, 2, 1, 3].map((n) => ({ x: n * 40, y: n * 11 })) }
    expect(read(serializeLayer({ ...layer, marks: [line] })).marks).toEqual([line])
  })
})
