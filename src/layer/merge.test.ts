import { describe, expect, it } from 'vitest'
import { mergeLayers, type MergeResult } from './merge'
import { emptyLayer, LAYER_LIMITS, layerSchema, userItemsOf, type ArchiveEntry, type Layer, type Note, type UserItem, type UserItemType } from './model'
import { allBoards, clone, refundBoard } from './testBoards'

const T0 = '2026-01-01T00:00:00.000Z'
const T1 = '2026-01-02T00:00:00.000Z'
const T2 = '2026-01-03T00:00:00.000Z'

const layer = (part: Partial<Layer> = {}): Layer => ({ ...emptyLayer('demo'), ...part })
const response = (text = 'Done.'): ArchiveEntry['response'] => ({ respondsTo: 'feedback-aaaaaa', status: 'adopted', text, changed: [] })

/** One valid item of every kind. `text` goes into the field a reader would miss, `n` makes the ID. */
const item = {
  note: (text: string, n = 1, updatedAt = T0): Note => ({
    id: `note-item${n}aa`,
    kind: 'note',
    text,
    target: { type: 'board' },
    targetFingerprint: 'f',
    createdAt: T0,
    updatedAt,
  }),
  link: (text: string, n = 1): Layer['links'][number] => ({ id: `link-item${n}aa`, from: 'one', to: 'two', label: text, createdAt: T0 }),
  mark: (text: string, n = 1): Layer['marks'][number] => ({
    id: `mark-item${n}aa`,
    kind: 'sticky',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    text,
    createdAt: T0,
  }),
  proposal: (text: string, n = 1): Layer['proposals'][number] => ({
    id: `part-item${n}aa`,
    label: text,
    summary: '',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    createdAt: T0,
  }),
  /** A reconnect holds no text, so the text is the name of the part it now starts at. */
  reconnect: (text: string, n = 1): Layer['reconnects'][number] => ({
    id: `edit-item${n}aa`,
    relationshipId: `line-${n}`,
    from: text,
    createdAt: T0,
  }),
}
const LISTS = { note: 'notes', link: 'links', mark: 'marks', proposal: 'proposals', reconnect: 'reconnects' } as const
const TYPES = Object.keys(LISTS) as UserItemType[]

/** A user item as the layer keeps it, with the text in the field that carries it. */
const make = (type: UserItemType, text: string, n = 1): UserItem => ({ type, item: item[type](text, n) }) as UserItem
const withItems = (l: Layer, type: UserItemType, items: UserItem[]): Layer => ({ ...l, [LISTS[type]]: items.map((x) => x.item) })
const live = (...items: UserItem[]): Layer =>
  TYPES.reduce(
    (l, type) =>
      withItems(
        l,
        type,
        items.filter((x) => x.type === type),
      ),
    layer(),
  )
const entry = (x: UserItem, archivedAt = T1, answer = response()): ArchiveEntry => ({ ...x, response: answer, archivedAt }) as ArchiveEntry
const archived = (...items: UserItem[]): Layer => layer({ archive: items.map((x) => entry(x)) })

function merged(result: MergeResult): { layer: Layer; keepsTheirs: boolean } {
  if (!result.ok) throw new Error(`The merge failed: ${result.reason}`)
  return result
}
const merge = (base: Layer | undefined, mine: Layer, theirs: Layer) => merged(mergeLayers(base, mine, theirs))

describe('the board of the layer', () => {
  it('does not merge the layers of two boards', () => {
    expect(mergeLayers(undefined, layer(), emptyLayer('other'))).toEqual({ ok: false, reason: 'board' })
  })

  it('takes the format, the version and the board from mine', () => {
    expect(merge(undefined, layer(), layer()).layer).toEqual(layer())
  })
})

describe.each(TYPES)('a list of items: %s', (type) => {
  const a = make(type, 'a')
  const b = make(type, 'b')
  const c = make(type, 'c')
  const list = (l: Layer) => l[LISTS[type]]

  it('keeps an item added on either side', () => {
    const mine = live(make(type, 'mine', 1))
    const theirs = live(make(type, 'theirs', 2))
    for (const base of [undefined, layer()]) {
      const r = merge(base, mine, theirs)
      expect(list(r.layer)).toEqual([...list(mine), ...list(theirs)])
      expect(r.keepsTheirs).toBe(true)
    }
  })

  it('deletes an item that one side deleted and the other left alone', () => {
    expect(merge(live(a), layer(), live(a))).toEqual({ ok: true, layer: layer(), keepsTheirs: true })
    expect(merge(live(a), live(a), layer())).toEqual({ ok: true, layer: layer(), keepsTheirs: true })
  })

  it('keeps an item that one side deleted and the other changed', () => {
    expect(merge(live(a), layer(), live(b))).toEqual({ ok: true, layer: live(b), keepsTheirs: true })
    expect(merge(live(a), live(b), layer())).toEqual({ ok: true, layer: live(b), keepsTheirs: true })
  })

  it('takes a change of one side', () => {
    expect(merge(live(a), live(b), live(a))).toEqual({ ok: true, layer: live(b), keepsTheirs: true })
    expect(merge(live(a), live(a), live(b))).toEqual({ ok: true, layer: live(b), keepsTheirs: true })
  })

  it('takes the same change of both sides once', () => {
    expect(merge(live(a), live(b), live(b))).toEqual({ ok: true, layer: live(b), keepsTheirs: true })
  })

  it('lets mine win a double change, and says that theirs is not kept', () => {
    for (const base of [undefined, live(a)]) expect(merge(base, live(b), live(c))).toEqual({ ok: true, layer: live(b), keepsTheirs: false })
  })

  it('deletes an item that both sides deleted', () => {
    expect(merge(live(a), layer(), layer())).toEqual({ ok: true, layer: layer(), keepsTheirs: true })
  })

  it('archives an item that one side archived and the other left alone', () => {
    expect(merge(live(a), archived(a), live(a))).toEqual({ ok: true, layer: archived(a), keepsTheirs: true })
    expect(merge(live(a), live(a), archived(a))).toEqual({ ok: true, layer: archived(a), keepsTheirs: true })
  })

  it('keeps the archived item that one side archived and the other deleted', () => {
    expect(merge(live(a), archived(a), layer()).layer).toEqual(archived(a))
    expect(merge(live(a), layer(), archived(a)).layer).toEqual(archived(a))
  })

  it('keeps the edited item on the map when the other side archived the old one', () => {
    // Mine archived what theirs then edited: nothing of theirs is missing.
    expect(merge(live(a), archived(a), live(b))).toEqual({ ok: true, layer: live(b), keepsTheirs: true })
    // Theirs archived what mine edited: their archive entry goes, so their version is reported.
    expect(merge(live(a), live(b), archived(a))).toEqual({ ok: true, layer: live(b), keepsTheirs: false })
  })

  it('keeps an edit of mine that mine then archived, against another edit of theirs', () => {
    expect(merge(live(a), archived(b), live(c))).toEqual({ ok: true, layer: archived(b), keepsTheirs: false })
  })

  it('reports an edit of theirs that theirs then archived, against another edit of mine', () => {
    expect(merge(live(a), live(b), archived(c))).toEqual({ ok: true, layer: live(b), keepsTheirs: false })
  })

  it('keeps an archived edit of mine when theirs restored the old item', () => {
    expect(merge(archived(a), archived(b), live(a))).toEqual({ ok: true, layer: archived(b), keepsTheirs: false })
  })

  it('keeps the live item when both sides have the same content and no shared version', () => {
    expect(merge(undefined, archived(a), live(a))).toEqual({ ok: true, layer: live(a), keepsTheirs: true })
    expect(merge(undefined, live(a), archived(a))).toEqual({ ok: true, layer: live(a), keepsTheirs: false })
  })

  it('keeps a restored item on the map when the other side dropped it or left it archived', () => {
    expect(merge(archived(a), live(b), archived(a)).layer).toEqual(live(b))
    expect(merge(archived(a), archived(a), live(b)).layer).toEqual(live(b))
    expect(merge(archived(a), layer(), live(a)).layer).toEqual(live(a))
    expect(merge(archived(a), live(a), layer()).layer).toEqual(live(a))
  })

  it('keeps both when a layer already holds an item on the map and in the archive', () => {
    const both = { ...live(a), archive: [entry(b)] }
    expect(merge(both, both, both)).toEqual({ ok: true, layer: both, keepsTheirs: true })
    expect(merge(undefined, both, layer()).layer).toEqual(both)
    expect(merge(undefined, layer(), both).layer).toEqual(both)
    expect(merge(live(a), both, live(c)).layer).toEqual({ ...live(c), archive: [entry(b)] })
  })

  it('drops no item when two items have the same ID', () => {
    const twins = live(a, b)
    expect(merge(twins, twins, twins)).toEqual({ ok: true, layer: twins, keepsTheirs: true })
    expect(merge(undefined, twins, layer()).layer).toEqual(twins)
    expect(merge(undefined, layer(), twins).layer).toEqual(twins)
    // Mine deleted the first twin, which moves the second one up. Theirs changed the second one.
    expect(list(merge(twins, live(b), live(a, c)).layer)).toEqual(list(live(b, c)))
    const inArchive = archived(a, b)
    expect(merge(inArchive, inArchive, inArchive).layer).toEqual(inArchive)
    // It is not clear which twin was archived, so both stay.
    expect(merge(live(a, b), archived(a), live(a, c)).layer).toEqual({ ...live(c), archive: [entry(a)] })
  })
})

describe('an item that both sides hold', () => {
  // Only a hand-edited or damaged file holds such layers.
  const v = make('note', 'v')
  const m = make('note', 'm')
  const both = { ...live(v), archive: [entry(v)] }

  it('is reported when each side dropped another copy of it', () => {
    expect(merge(both, archived(v), live(v))).toEqual({ ok: true, layer: layer(), keepsTheirs: false })
    expect(merge(both, live(v), archived(v))).toEqual({ ok: true, layer: layer(), keepsTheirs: false })
  })

  it('is reported when mine changed one copy and theirs dropped the other', () => {
    expect(merge(both, { ...live(m), archive: [entry(v)] }, live(v))).toEqual({ ok: true, layer: live(m), keepsTheirs: false })
  })

  it('is reported when mine dropped one twin and theirs changed the other', () => {
    expect(merge(live(v, v), live(v), live(make('note', 'w'), v))).toEqual({ ok: true, layer: live(make('note', 'w')), keepsTheirs: false })
  })

  it('is not reported while one copy of it is in the result', () => {
    expect(merge(both, live(v), both)).toEqual({ ok: true, layer: live(v), keepsTheirs: true })
    expect(merge(live(v, v), live(v), live(v, v))).toEqual({ ok: true, layer: live(v), keepsTheirs: true })
  })
})

describe('reconnects', () => {
  const at = (n: number, line: string, from: string) => ({ ...item.reconnect(from, n), relationshipId: line })
  const lines = (...reconnects: Layer['reconnects']) => layer({ reconnects })

  it('match by the connection, so one connection never has two', () => {
    const mine = lines(at(1, 'x', 'mine'))
    const theirs = lines(at(2, 'x', 'theirs'), at(3, 'y', 'theirs'))
    expect(merge(undefined, mine, theirs)).toEqual({ ok: true, layer: lines(at(1, 'x', 'mine'), at(3, 'y', 'theirs')), keepsTheirs: false })
    expect(merge(lines(at(4, 'x', 'base')), mine, theirs)).toMatchObject({
      layer: { reconnects: [at(1, 'x', 'mine'), at(3, 'y', 'theirs')] },
      keepsTheirs: false,
    })
  })

  it('take one that replaced another one on the same connection', () => {
    const base = lines(at(1, 'x', 'base'))
    const next = lines(at(2, 'x', 'next'))
    expect(merge(base, next, base)).toEqual({ ok: true, layer: next, keepsTheirs: true })
    expect(merge(base, base, next)).toEqual({ ok: true, layer: next, keepsTheirs: true })
    expect(merge(base, next, lines())).toEqual({ ok: true, layer: next, keepsTheirs: true })
  })

  it('keep the archived one of mine next to a new one of theirs', () => {
    const old = at(1, 'x', 'old')
    const filed = layer({ archive: [entry({ type: 'reconnect', item: old })] })
    expect(merge(lines(old), filed, lines(at(2, 'x', 'new')))).toEqual({
      ok: true,
      layer: { ...filed, reconnects: [at(2, 'x', 'new')] },
      keepsTheirs: true,
    })
  })
})

describe('two windows on one note', () => {
  it('keeps a text edit of mine when theirs confirmed the note later', () => {
    const base = layer({ notes: [item.note('a', 1, T0)] })
    const mine = layer({ notes: [item.note('b', 1, T1)] })
    const theirs = layer({ notes: [{ ...item.note('a', 1, T2), targetFingerprint: 'g' }] })
    expect(merge(base, mine, theirs)).toEqual({ ok: true, layer: mine, keepsTheirs: false })
  })

  it.each([
    ['later', T2, T1],
    ['earlier', T1, T2],
  ])('lets mine win, with the %s time too', (_name, mineAt, theirsAt) => {
    const mine = layer({ notes: [item.note('b', 1, mineAt)] })
    const theirs = layer({ notes: [item.note('c', 1, theirsAt)] })
    expect(merge(layer({ notes: [item.note('a')] }), mine, theirs)).toEqual({ ok: true, layer: mine, keepsTheirs: false })
  })
})

describe('the archive', () => {
  const a = make('note', 'a')

  it('treats entries that differ only in the time as equal', () => {
    const early = layer({ archive: [entry(a, T1)] })
    const late = layer({ archive: [entry(a, T2)] })
    expect(merge(undefined, early, late)).toEqual({ ok: true, layer: early, keepsTheirs: true })
    expect(merge(undefined, late, early)).toEqual({ ok: true, layer: early, keepsTheirs: true })
    expect(merge(early, layer(), late)).toEqual({ ok: true, layer: layer(), keepsTheirs: true })
    expect(merge(early, late, layer())).toEqual({ ok: true, layer: layer(), keepsTheirs: true })
  })

  it('compares the times as times, not as text', () => {
    const whole = layer({ archive: [entry(a, '2026-01-01T00:00:00Z')] })
    const later = layer({ archive: [entry(a, '2026-01-01T00:00:00.500Z')] })
    expect(merge(undefined, whole, later).layer).toEqual(whole)
    expect(merge(undefined, later, whole).layer).toEqual(whole)
  })

  it('takes their change when mine changed only the time', () => {
    const other = layer({ archive: [entry(a, T1, response('Other.'))] })
    const late = layer({ archive: [entry(a, T2)] })
    expect(merge(layer({ archive: [entry(a, T1)] }), late, other)).toEqual({ ok: true, layer: other, keepsTheirs: true })
    expect(merge(layer({ archive: [entry(a, T1)] }), other, late)).toEqual({ ok: true, layer: other, keepsTheirs: true })
  })

  it('puts an edited item on the map when mine changed only the answer on it', () => {
    const base = layer({ archive: [entry(a, T1, response('One.'))] })
    const mine = layer({ archive: [entry(a, T1, response('Two.'))] })
    expect(merge(base, mine, live(make('note', 'b')))).toEqual({ ok: true, layer: live(make('note', 'b')), keepsTheirs: true })
  })

  it('lets mine win when the answers differ', () => {
    const mine = layer({ archive: [entry(a, T1, response('One.'))] })
    const theirs = layer({ archive: [entry(a, T1, response('Two.'))] })
    expect(merge(undefined, mine, theirs)).toEqual({ ok: true, layer: mine, keepsTheirs: false })
  })
})

describe('answers and kept answers', () => {
  const answer = (id: string, text: string) => ({ id, response: response(text) })

  it('merges answers by the item they answer', () => {
    const base = layer({ answers: [answer('note-item1aa', 'a'), answer('note-item2aa', 'a')] })
    const mine = layer({ answers: [answer('note-item1aa', 'b'), answer('note-item2aa', 'a')] })
    const theirs = layer({ answers: [answer('note-item1aa', 'a'), answer('note-item3aa', 'c')] })
    const r = merge(base, mine, theirs)
    expect(r.layer.answers).toEqual([answer('note-item1aa', 'b'), answer('note-item3aa', 'c')])
    expect(r.keepsTheirs).toBe(true)
    expect(merge(undefined, mine, theirs)).toMatchObject({ layer: { answers: [mine.answers[0], mine.answers[1], theirs.answers[1]] }, keepsTheirs: false })
  })

  it('merges the kept answers as a set', () => {
    const r = merge(layer({ kept: ['one', 'two'] }), layer({ kept: ['one', 'two', 'three'] }), layer({ kept: ['two', 'four'] }))
    expect(r.layer.kept).toEqual(['two', 'three', 'four'])
    expect(r.keepsTheirs).toBe(true)
    expect(merge(undefined, layer({ kept: ['one'] }), layer({ kept: ['one'] })).layer.kept).toEqual(['one'])
  })
})

describe('layout', () => {
  const p = (x: number) => ({ x, y: 0 })
  const s = (width: number) => ({ width, height: 1 })

  it('merges positions and sizes by key, and mine stays when both sides gave one card another place or size', () => {
    const base = layer({ positions: { both: p(0), gone: p(0), moved: p(0) }, sizes: { both: s(0) } })
    const mine = layer({ positions: { both: p(1), moved: p(0), constructor: p(9) }, sizes: { both: s(1) } })
    const theirs = layer({ positions: { both: p(2), gone: p(0), moved: p(5), new: p(6) }, sizes: { both: s(2), new: s(3) } })
    const r = merge(base, mine, theirs)
    expect(r.layer.positions).toEqual({ both: p(1), moved: p(5), constructor: p(9), new: p(6) })
    expect(r.layer.sizes).toEqual({ both: s(1), new: s(3) })
    // Both sides gave the cards `both` another place and size, so the ones of theirs lose.
    expect(r.keepsTheirs).toBe(false)
    expect(Object.hasOwn(r.layer.sizes, 'constructor')).toBe(false)
  })

  describe.each([
    ['a card place', (value: ReturnType<typeof p>) => layer({ positions: { card: value } }), p],
    ['a card size', (value: ReturnType<typeof s>) => layer({ sizes: { card: value } }), s],
  ] as const)('%s', (_name, of, make) => {
    const [a, b, c] = [make(0), make(1), make(2)] as [never, never, never]

    it('is reported when mine and theirs both changed it to something else, with or without a base', () => {
      for (const base of [layer(), of(a)]) expect(merge(base, of(b), of(c))).toEqual({ ok: true, layer: of(b), keepsTheirs: false })
      expect(merge(undefined, of(b), of(c))).toEqual({ ok: true, layer: of(b), keepsTheirs: false })
    })

    it('is not reported when both sides agree, when one side changed it, or when it has no conflict', () => {
      expect(merge(of(a), of(b), of(b))).toEqual({ ok: true, layer: of(b), keepsTheirs: true })
      expect(merge(undefined, of(b), of(b))).toEqual({ ok: true, layer: of(b), keepsTheirs: true })
      expect(merge(of(a), of(a), of(c))).toEqual({ ok: true, layer: of(c), keepsTheirs: true })
      expect(merge(of(a), of(b), of(a))).toEqual({ ok: true, layer: of(b), keepsTheirs: true })
      expect(merge(layer(), of(b), layer())).toEqual({ ok: true, layer: of(b), keepsTheirs: true })
      expect(merge(layer(), layer(), of(c))).toEqual({ ok: true, layer: of(c), keepsTheirs: true })
      expect(merge(of(a), of(a), of(a))).toEqual({ ok: true, layer: of(a), keepsTheirs: true })
    })

    it('is not reported when the other side only took it away', () => {
      expect(merge(of(a), of(b), layer())).toEqual({ ok: true, layer: of(b), keepsTheirs: true })
      expect(merge(of(a), layer(), of(a))).toEqual({ ok: true, layer: layer(), keepsTheirs: true })
    })
  })

  it('does not report two sides that moved different cards', () => {
    const base = layer({ positions: { one: p(0), two: p(0) } })
    const r = merge(base, layer({ positions: { one: p(1), two: p(0) } }), layer({ positions: { one: p(0), two: p(2) } }))
    expect(r).toEqual({ ok: true, layer: layer({ positions: { one: p(1), two: p(2) } }), keepsTheirs: true })
  })

  it('reads only own keys, such as a part named "constructor"', () => {
    const named = layer({ positions: { constructor: p(1) }, sizes: { valueof: s(1) } })
    expect(merge(layer(), layer(), named).layer).toEqual(named)
    expect(merge(named, named, layer()).layer).toEqual(layer())
    const rect = { x: 0, y: 0, width: 1, height: 1 }
    const placed = layer({ placed: { one: rect, constructor: rect } })
    expect(merge(layer({ placed: { one: rect } }), placed, layer({ placed: { one: { ...rect, x: 1 } } })).layer).toEqual(placed)
    expect(merge(placed, layer({ placed: { one: rect } }), placed).layer.placed).toEqual({ one: rect })
    const both = layer({ placed: { one: rect, constructor: { ...rect, x: 1 } } })
    expect(merge(placed, layer({ placed: { one: rect } }), both).layer.placed).toEqual({ one: rect })
  })
})

describe('whole values', () => {
  const rect = (x: number) => ({ one: { x, y: 0, width: 1, height: 1 } })
  const sent = (n: number): Layer['sent'] => ({ feedbackId: 'feedback-aaaaaa', baseRevision: n, at: T0, items: [] })
  const other = (revision: number) => ({ ...refundBoard(), revision })
  const values: [string, Partial<Layer>, Partial<Layer>, Partial<Layer>][] = [
    ['placed with laidOut', { placed: rect(0), laidOut: 'a' }, { placed: rect(1), laidOut: 'b' }, { placed: rect(2), laidOut: 'c' }],
    ['reviewed', { reviewed: other(1) }, { reviewed: other(2) }, { reviewed: other(3) }],
    ['sent', { sent: sent(1) }, { sent: sent(2) }, { sent: sent(3) }],
  ]

  it.each(values)('%s is theirs when mine equals base, and mine otherwise', (_name, a, b, c) => {
    expect(merge(layer(a), layer(a), layer(b))).toEqual({ ok: true, layer: layer(b), keepsTheirs: true })
    expect(merge(layer(a), layer(b), layer(a))).toEqual({ ok: true, layer: layer(b), keepsTheirs: true })
    expect(merge(layer(a), layer(b), layer(c)).layer).toEqual(layer(b))
    expect(merge(undefined, layer(), layer(b)).layer).toEqual(layer(b))
    expect(merge(layer(a), layer(a), layer())).toEqual({ ok: true, layer: layer(), keepsTheirs: true })
    expect(Object.keys(merge(layer(a), layer(), layer(a)).layer)).toEqual(Object.keys(layer()))
  })

  it.each(values)('%s is reported when mine and theirs both changed it to something else', (_name, a, b, c) => {
    expect(merge(layer(a), layer(b), layer(c))).toEqual({ ok: true, layer: layer(b), keepsTheirs: false })
    expect(merge(layer(), layer(b), layer(c))).toEqual({ ok: true, layer: layer(b), keepsTheirs: false })
    expect(merge(undefined, layer(b), layer(c))).toEqual({ ok: true, layer: layer(b), keepsTheirs: false })
  })

  it.each(values)('%s is not reported when both agree, when one side changed it, or when nothing changed', (_name, a, b) => {
    expect(merge(layer(a), layer(b), layer(b))).toEqual({ ok: true, layer: layer(b), keepsTheirs: true })
    expect(merge(undefined, layer(b), layer(b))).toEqual({ ok: true, layer: layer(b), keepsTheirs: true })
    expect(merge(layer(a), layer(a), layer(b))).toEqual({ ok: true, layer: layer(b), keepsTheirs: true })
    expect(merge(layer(a), layer(b), layer(a))).toEqual({ ok: true, layer: layer(b), keepsTheirs: true })
    expect(merge(undefined, layer(b), layer())).toEqual({ ok: true, layer: layer(b), keepsTheirs: true })
    expect(merge(layer(a), layer(a), layer(a))).toEqual({ ok: true, layer: layer(a), keepsTheirs: true })
  })

  it('never splits placed from laidOut', () => {
    const a = { placed: rect(0), laidOut: 'a' }
    expect(merge(layer(a), layer({ ...a, laidOut: 'b' }), layer({ ...a, placed: rect(2) })).layer).toEqual(layer({ ...a, laidOut: 'b' }))
  })
})

describe('order and equality', () => {
  const n = (id: number) => item.note('a', id)

  it('keeps my order and adds theirs at the end', () => {
    const r = merge(layer({ notes: [n(1), n(2)] }), layer({ notes: [n(2), n(1), n(3)] }), layer({ notes: [n(4), n(1), n(2)] }))
    expect(r.layer.notes.map((x) => x.id)).toEqual([n(2), n(1), n(3), n(4)].map((x) => x.id))
  })

  it('takes their order when mine did not change the list', () => {
    const base = layer({ notes: [n(1), n(2)] })
    const theirs = layer({ notes: [n(3), n(2), n(1)] })
    expect(merge(base, base, theirs).layer.notes).toEqual(theirs.notes)
  })

  it('does not see another key order as a change', () => {
    const { id, ...rest } = item.note('a')
    const turned = layer({ notes: [{ ...rest, id }] })
    expect(merge(turned, layer({ notes: [item.note('a')] }), layer({ notes: [item.note('b')] }))).toMatchObject({
      keepsTheirs: true,
      layer: { notes: [item.note('b')] },
    })
  })

  it('does not see a field that is set to undefined as a change', () => {
    const base = layer({ marks: [item.mark('a')] })
    const mine = layer({ marks: [Object.assign({ note: undefined }, item.mark('a'))] })
    expect(merge(base, mine, layer()).layer.marks).toEqual([])
  })

  it('sees a field that one side set and the other holds as undefined', () => {
    const bare = layer({ marks: [Object.assign({ note: undefined }, item.mark('a'))] })
    const noted = layer({ marks: [{ ...item.mark('a'), note: 'x' }] })
    expect(merge(undefined, bare, noted)).toMatchObject({ layer: bare, keepsTheirs: false })
    expect(merge(undefined, noted, bare)).toMatchObject({ layer: noted, keepsTheirs: false })
    expect(merge(bare, layer({ marks: [item.mark('a')] }), noted)).toEqual({ ok: true, layer: noted, keepsTheirs: true })
  })

  it('sees a list that only got longer or shorter as a change', () => {
    const stroke = (count: number) =>
      layer({ marks: [{ id: 'mark-item1aa', kind: 'stroke', points: [1, 2, 3].slice(0, count).map((x) => ({ x, y: 0 })), createdAt: T0 }] })
    expect(merge(stroke(2), stroke(3), stroke(2))).toEqual({ ok: true, layer: stroke(3), keepsTheirs: true })
    expect(merge(stroke(2), stroke(2), stroke(3))).toEqual({ ok: true, layer: stroke(3), keepsTheirs: true })
    expect(merge(stroke(3), stroke(2), stroke(3))).toEqual({ ok: true, layer: stroke(2), keepsTheirs: true })
  })

  it('changes none of its inputs', () => {
    const inputs = [live(make('note', 'a'), make('mark', 'a', 2)), archived(make('note', 'b')), live(make('note', 'c'), make('mark', 'c', 3))] as const
    const before = clone(inputs)
    merge(...inputs)
    expect(inputs).toEqual(before)
  })
})

describe('limits', () => {
  const many = (count: number, prefix: string): Layer['notes'] =>
    Array.from({ length: count }, (_, i) => ({ ...item.note('a'), id: `note-${prefix}${String(i).padStart(6, '0')}` }))

  it('refuses a result over a limit', () => {
    const mine = layer({ notes: many(LAYER_LIMITS.notes, 'm') })
    expect(merge(undefined, mine, mine).layer.notes).toHaveLength(LAYER_LIMITS.notes)
    expect(mergeLayers(undefined, mine, layer({ notes: many(1, 't') }))).toEqual({ ok: false, reason: 'limit' })
  })

  it.each(['links', 'marks', 'proposals', 'reconnects', 'archive', 'answers', 'kept', 'positions', 'sizes'] as const)('refuses too many %s', (field) => {
    const limit = field === 'kept' ? LAYER_LIMITS.answers : LAYER_LIMITS[field]
    const side = (prefix: string, count: number): Layer => {
      const numbers = Array.from({ length: count }, (_, i) => i)
      const id = (kind: string, i: number) => `${kind}-${prefix}${String(i).padStart(6, '0')}`
      const l = layer()
      for (const i of numbers) {
        if (field === 'links') l.links.push({ ...item.link('a'), id: id('link', i) })
        if (field === 'marks') l.marks.push({ ...item.mark('a'), id: id('mark', i) })
        if (field === 'proposals') l.proposals.push({ ...item.proposal('a'), id: id('part', i) })
        if (field === 'reconnects') l.reconnects.push({ ...item.reconnect('a'), id: id('edit', i), relationshipId: id('line', i) })
        if (field === 'archive') l.archive.push({ type: 'note', item: { ...item.note('a'), id: id('note', i) }, response: response(), archivedAt: T0 })
        if (field === 'answers') l.answers.push({ id: id('note', i), response: response() })
        if (field === 'kept') l.kept.push(id('note', i))
        if (field === 'positions') l.positions[id('c', i)] = { x: 0, y: 0 }
        if (field === 'sizes') l.sizes[id('c', i)] = { width: 1, height: 1 }
      }
      return l
    }
    const full = side('m', limit - 1)
    expect(layerSchema.safeParse(merge(undefined, full, side('t', 1)).layer).success).toBe(true)
    expect(mergeLayers(undefined, full, side('t', 2))).toEqual({ ok: false, reason: 'limit' })
  })
})

describe('every field of the layer', () => {
  /** A change of each field that can differ between two layers of one board. A new field of the schema needs one here. */
  const change: { [K in keyof Required<Layer>]: Partial<Layer> } = {
    format: {},
    schemaVersion: {},
    boardId: {},
    positions: { positions: { one: { x: 1, y: 2 } } },
    sizes: { sizes: { one: { width: 1, height: 2 } } },
    placed: { placed: { one: { x: 1, y: 2, width: 3, height: 4 } } },
    notes: { notes: [item.note('a')] },
    links: { links: [item.link('a')] },
    marks: { marks: [item.mark('a')] },
    proposals: { proposals: [item.proposal('a')] },
    reconnects: { reconnects: [item.reconnect('a')] },
    archive: { archive: [entry(make('note', 'a', 2))] },
    answers: { answers: [{ id: 'note-item1aa', response: response() }] },
    kept: { kept: ['note-item1aa'] },
    sent: { sent: { feedbackId: 'feedback-aaaaaa', baseRevision: 1, at: T0, items: [] } },
    reviewed: { reviewed: refundBoard() },
    laidOut: { laidOut: 'a' },
  }

  it('has a case here', () => {
    expect(Object.keys(change).sort()).toEqual(Object.keys(layerSchema.shape).sort())
  })

  it.each(Object.entries(change))('%s is merged', (_field, part) => {
    expect(merge(layer(), layer(), layer(part)).layer).toEqual(layer(part))
    expect(merge(layer(), layer(part), layer()).layer).toEqual(layer(part))
    expect(merge(layer(part), layer(part), layer()).layer).toEqual(layer())
  })
})

// Generated layers

const SEEDS = 2000

/** A small seeded generator (mulberry32), so a failing seed is the same on every run. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const boards = allBoards().sort((a, b) => a.components.length - b.components.length)

interface Maker {
  next: () => number
  pick: (n: number) => number
  /** A text nobody wrote before, or one that the other side may write too. */
  text: (side: string) => string
}

function maker(seed: number): Maker {
  const next = random(seed)
  let count = 0
  const pick = (n: number) => Math.floor(next() * n)
  return { next, pick, text: (side) => (pick(6) === 0 ? `same${pick(2)}` : `${side}${count++}`) }
}

/** Which item numbers, part names and whole values one side may touch. Sides with disjoint numbers make no double change. */
interface Scope {
  side: string
  numbers: number[]
  whole: string[]
  degenerate: boolean
}

const time = (m: Maker) => [T0, T1, T2, '2026-01-02T00:00:00Z'][m.pick(4)] as string

function edit(m: Maker, l: Layer, scope: Scope): Layer {
  const type = TYPES[m.pick(TYPES.length)] as UserItemType
  const n = scope.numbers[m.pick(scope.numbers.length)] as number
  const id = make(type, 'x', n).item.id
  const list = userItemsOf(l).filter((x) => x.type === type)
  // A new reconnect on a connection has another ID, so it is found by the start of the ID.
  const at = list.findIndex((x) => x.item.id.startsWith(id))
  const filed = l.archive.findIndex((e) => e.item.id.startsWith(id))
  const fresh = (): UserItem => {
    const x = make(type, m.text(scope.side), n)
    if (x.type === 'note') x.item.updatedAt = time(m)
    return x
  }
  const without = (): Layer =>
    withItems(
      l,
      type,
      list.filter((_, i) => i !== at),
    )
  const file = (from: Layer, x: UserItem): Layer => ({ ...from, archive: [...from.archive, entry(x, time(m), response(`answer${m.pick(2)}`))] })
  const unfiled = (): Layer => ({ ...l, archive: l.archive.filter((_, i) => i !== filed) })
  const choice = m.pick(scope.degenerate ? 17 : 13)
  if (choice >= 13) {
    // A second item with the same ID, on the map or in the archive, often with the same content as the first one.
    const first = list[at] ?? l.archive[filed]
    const second = first && m.pick(3) > 0 ? ({ type, item: first.item } as UserItem) : fresh()
    return choice <= 14 ? withItems(l, type, [...list, second]) : file(l, second)
  }
  if (choice === 12) return withItems(l, type, list.toReversed())
  if (choice === 9) {
    const name = ['constructor', 'one', 'two', 'three', 'valueof', 'four'][n - 1] ?? `part-${n}`
    const positions = new Map(Object.entries(l.positions))
    const sizes = new Map(Object.entries(l.sizes))
    if (m.pick(3) === 0) positions.delete(name)
    else positions.set(name, { x: m.pick(4), y: 0 })
    if (m.pick(3) === 0) sizes.delete(name)
    else sizes.set(name, { width: m.pick(4), height: 0 })
    return { ...l, positions: Object.fromEntries(positions), sizes: Object.fromEntries(sizes) }
  }
  if (choice === 10) {
    const answers = l.answers.filter((a) => a.id !== id)
    const kept = l.kept.filter((k) => k !== id)
    if (m.pick(3) === 0) return { ...l, answers, kept }
    return { ...l, answers: [...answers, { id, response: response(m.text(scope.side)) }], kept: m.pick(2) === 0 ? kept : [...kept, id] }
  }
  if (choice === 11) {
    const field = scope.whole[m.pick(scope.whole.length)]
    if (field === 'placed') return { ...l, laidOut: `stamp${m.pick(3)}`, placed: { one: { x: m.pick(3), y: 0, width: 1, height: 1 } } }
    if (field === 'sent') return { ...l, sent: { feedbackId: 'feedback-aaaaaa', baseRevision: 1 + m.pick(3), at: T0, items: [] } }
    return m.pick(8) === 0 ? { ...l, reviewed: boards[m.pick(2)] } : l
  }
  if (at >= 0) {
    const was = list[at] as UserItem
    if (choice <= 2)
      return withItems(
        l,
        type,
        list.map((x, i) => (i === at ? fresh() : x)),
      )
    if (choice <= 4) return without()
    // Filed as it was, or edited first.
    return file(without(), choice <= 6 ? was : fresh())
  }
  if (filed >= 0) {
    const was = l.archive[filed] as ArchiveEntry
    if (choice <= 2) return unfiled()
    if (choice <= 4) return file(unfiled(), { type: was.type, item: was.item } as UserItem)
    if (choice === 5) return file(unfiled(), fresh())
    // Restored as it was, or edited after.
    const back = choice === 6 ? ({ type: was.type, item: was.item } as UserItem) : fresh()
    return withItems(unfiled(), type, [...list, back])
  }
  const added = fresh()
  // Each side gives a new reconnect an ID of its own, also on a connection that the other side moved too.
  if (added.type === 'reconnect') added.item.id = `${id}${m.pick(3)}`
  return withItems(l, type, [...list, added])
}

function edits(m: Maker, l: Layer, scope: Scope, count: number): Layer {
  let next = l
  for (let i = 0; i < count; i++) next = edit(m, next, scope)
  return next
}

const ALL = [1, 2, 3, 4, 5, 6]
const WHOLE = ['placed', 'sent', 'reviewed']

/**
 * A base with some copies of one item, on the map and in the archive, of which each side drops or changes one or two.
 * The app does not write such a layer, but a hand-edited file can hold it.
 */
function copies(seed: number) {
  const m = maker(seed)
  const type = TYPES[m.pick(TYPES.length)] as UserItemType
  const some = (count: number) => Array.from({ length: count }, () => make(type, `copy${m.pick(2)}`))
  const build = (onMap: UserItem[], filed: UserItem[]): Layer => ({ ...live(...onMap), archive: filed.map((x) => entry(x)) })
  const onMap = some(m.pick(3))
  const filed = some(m.pick(3))
  const side = (name: string): Layer => {
    const [a, b] = [[...onMap], [...filed]]
    for (let i = 0; i <= m.pick(2); i++) {
      const list = m.pick(2) === 0 ? a : b
      list.splice(m.pick(list.length), 1, ...(m.pick(3) === 0 ? [make(type, m.text(name))] : []))
    }
    return build(a, b)
  }
  return { base: build(onMap, filed), mine: side('mine'), theirs: side('theirs') }
}

/**
 * A base and two sides. Every fourth has no shared version. Every third has layers the app would not write, and half of those
 * are about the copies of one item.
 */
function generated(seed: number): { base: Layer | undefined; mine: Layer; theirs: Layer } {
  if (seed % 6 === 0) return copies(seed)
  const m = maker(seed)
  const degenerate = seed % 3 === 0
  const scope = (side: string): Scope => ({ side, numbers: ALL.slice(0, 1 + m.pick(degenerate ? 2 : 6)), whole: WHOLE, degenerate })
  const base = edits(m, layer(), scope('base'), m.pick(20))
  const mine = edits(m, base, scope('mine'), m.pick(10))
  const theirs = edits(m, base, scope('theirs'), m.pick(10))
  return { base: seed % 4 === 0 ? undefined : base, mine, theirs }
}

/** A base and two sides that never touch the same thing. */
function disjoint(seed: number) {
  const m = maker(seed)
  const base = edits(m, layer(), { side: 'base', numbers: ALL, whole: WHOLE, degenerate: false }, m.pick(25))
  const mine = edits(m, base, { side: 'mine', numbers: [1, 3, 5], whole: ['placed'], degenerate: false }, m.pick(12))
  const theirs = edits(m, base, { side: 'theirs', numbers: [2, 4, 6], whole: ['sent', 'reviewed'], degenerate: false }, m.pick(12))
  return { base, mine, theirs }
}

/** A layer with its lists in a fixed order, as text. */
function sorted(l: Layer): unknown {
  const lists = [l.notes, l.links, l.marks, l.proposals, l.reconnects, l.archive, l.answers, l.kept]
  const { notes: _n, links: _l, marks: _m, proposals: _p, reconnects: _r, archive: _a, answers: _s, kept: _k, ...rest } = l
  return [rest, lists.map((list) => list.map((x) => JSON.stringify(x)).toSorted())]
}

/** Everything written in a layer, on the map or in the archive, by item ID. */
function written(l: Layer | undefined): Set<string> {
  if (!l) return new Set()
  return new Set([...userItemsOf(l), ...l.archive].map((x) => `${x.item.id} ${JSON.stringify(x.item)}`))
}

function eachSeed(check: (seed: number) => void) {
  for (let seed = 1; seed <= SEEDS; seed++) {
    try {
      check(seed)
    } catch (error) {
      throw new Error(`Seed ${seed}`, { cause: error })
    }
  }
}

/** A cheap check for the loops: the message of `expect` is only built for a pair that differs. */
function same(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) expect(a).toEqual(b)
}

describe('generated layers', () => {
  const cases: ReturnType<typeof generated>[] = []
  const at = (seed: number) => (cases[seed] ??= generated(seed))

  it('are valid, and hold every kind of conflict', () => {
    let conflicts = 0
    let archives = 0
    eachSeed((seed) => {
      const { base, mine, theirs } = at(seed)
      if (seed % 25 === 0) for (const l of [base ?? mine, mine, theirs]) expect(layerSchema.safeParse(l).success).toBe(true)
      const r = merge(base, mine, theirs)
      if (!r.keepsTheirs) conflicts++
      if (r.layer.archive.length > 0) archives++
    })
    expect(conflicts).toBeGreaterThan(SEEDS / 4)
    expect(conflicts).toBeLessThan((SEEDS * 3) / 4)
    expect(archives).toBeGreaterThan(SEEDS / 4)
  })

  it('give a layer back when it is merged with itself', () => {
    eachSeed((seed) => {
      const { base, mine } = at(seed)
      for (const shared of [base, mine, undefined]) same(merge(shared, mine, mine), { ok: true, layer: mine, keepsTheirs: true })
    })
  })

  it('give mine when theirs did not change', () => {
    eachSeed((seed) => {
      const { base, mine } = at(seed)
      if (base) same(merge(base, mine, base), { ok: true, layer: mine, keepsTheirs: true })
    })
  })

  it('give theirs when mine did not change', () => {
    eachSeed((seed) => {
      const { base, theirs } = at(seed)
      if (base) same(merge(base, base, theirs), { ok: true, layer: theirs, keepsTheirs: true })
    })
  })

  it('give the same with the sides swapped when no thing changed on both sides', () => {
    eachSeed((seed) => {
      const { base, mine, theirs } = disjoint(seed)
      const one = merge(base, mine, theirs)
      const other = merge(base, theirs, mine)
      same([one.keepsTheirs, other.keepsTheirs], [true, true])
      same(sorted(one.layer), sorted(other.layer))
    })
  })

  it('hold every item of theirs when the merge says it keeps theirs', () => {
    eachSeed((seed) => {
      const { base, mine, theirs } = at(seed)
      const r = merge(base, mine, theirs)
      if (!r.keepsTheirs) return
      const result = written(r.layer)
      const ids = new Set([...result].map((x) => x.split(' ')[0]))
      const before = written(base)
      for (const x of written(theirs)) {
        if (result.has(x)) continue
        // Only an item theirs left as it was may be gone or changed, and gone only when mine has no such item.
        // Of an item that a layer holds twice, one copy may go with each side, so only the content counts there.
        const id = x.split(' ')[0] ?? ''
        const twice = [base, mine, theirs].some((l) => l && [...userItemsOf(l), ...l.archive].filter((y) => y.item.id === id).length > 1)
        const mineHasIt = twice ? written(mine).has(x) : [...written(mine)].some((y) => y.split(' ')[0] === id)
        if (!before.has(x) || (mineHasIt && (twice || !ids.has(id)))) throw new Error(`Theirs lost ${x}`)
      }
    })
  })

  it('lose no text that a side wrote', () => {
    eachSeed((seed) => {
      const { base, mine, theirs } = at(seed)
      const r = merge(base, mine, theirs)
      const result = written(r.layer)
      const before = written(base)
      const [m, t] = [written(mine), written(theirs)]
      for (const [side, other] of [
        [m, t],
        [t, m],
      ] as const) {
        for (const x of side) {
          const kept = result.has(x) || (!r.keepsTheirs && t.has(x))
          // The side left it as it was, and the other side deleted, archived or changed it.
          const otherRemovedIt = before.has(x) && !other.has(x)
          if (!kept && !otherRemovedIt) throw new Error(`The merge lost ${x}`)
        }
      }
    })
  })

  it('hold at most one reconnect for each connection', () => {
    const lines = (l: Layer) => l.reconnects.map((r) => r.relationshipId)
    const single = (l: Layer) => new Set(lines(l)).size === l.reconnects.length
    eachSeed((seed) => {
      const { base, mine, theirs } = at(seed)
      if (single(mine) && single(theirs)) same(single(merge(base, mine, theirs).layer), true)
    })
  })

  it('pass the schema after the merge', () => {
    eachSeed((seed) => {
      const { base, mine, theirs } = at(seed)
      const { reviewed, ...rest } = merge(base, mine, theirs).layer
      // The board in `reviewed` is slow to check and the merge never changes it, so few seeds check it.
      const checked = layerSchema.safeParse(seed % 20 === 0 ? { ...rest, reviewed } : rest)
      if (!checked.success) throw new Error('The result is not a valid layer')
    })
  })
})
