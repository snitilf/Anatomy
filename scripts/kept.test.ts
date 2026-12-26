import { describe, expect, it } from 'vitest'
import { LAYER_VERSION, emptyLayer } from '../src/layer/model'
import { layerSchema } from '../src/layer/schema'
import { copiesToRemove, LAYER_KEYS, MAX_COPIES, workIn } from './release/bridge.mjs'

type KeptCopy = Parameters<typeof copiesToRemove>[0][number]

/** A kept copy, kept at `time`, that holds these parts of the user's work. Undefined: it cannot be read. */
const copy = (time: number, ...work: string[] | [undefined]): KeptCopy => ({
  base: `copy.${time.toString(16).padStart(16, '0')}.json`,
  time,
  work: work[0] === undefined && work.length === 1 ? undefined : new Set(work as string[]),
})
/** `count` copies kept at the times 1, 2, 3 and on, each holding these parts. */
const many = (count: number, ...work: string[]) => Array.from({ length: count }, (_, i) => copy(i + 1, ...work))
const fileAt = (time: number) => copy(time).base

describe('the copies that go to make room for one more', () => {
  it('are none below the limit', () => {
    expect(copiesToRemove(many(MAX_COPIES - 1, 'item note-a'))).toEqual([])
    expect(copiesToRemove([])).toEqual([])
  })

  it('are the oldest one at the limit, when newer copies hold all that it holds', () => {
    expect(copiesToRemove(many(MAX_COPIES, 'item note-a'))).toEqual([fileAt(1)])
  })

  it('are as many as the folder holds over the limit, the oldest first', () => {
    expect(copiesToRemove(many(MAX_COPIES + 2, 'item note-a'))).toEqual([fileAt(3), fileAt(2), fileAt(1)])
  })

  it('never hold the newest copy of an item: the oldest copy stays when it alone holds a note', () => {
    const copies = [copy(1, 'item note-only'), ...many(MAX_COPIES, 'item note-a').slice(1)]
    expect(copiesToRemove(copies)).toEqual([fileAt(2)])
  })

  it('never hold the newest copy of a moved card, a resized card or a kept answer', () => {
    for (const part of ['card at refund-request', 'card size refund-request', 'kept note-a']) {
      const copies = [copy(1, 'item note-a', part), ...many(MAX_COPIES, 'item note-a').slice(1)]
      expect(copiesToRemove(copies), part).toEqual([fileAt(2)])
    }
  })

  it('count a part as held by the newer copy that has it, whatever else that copy holds', () => {
    const copies = [copy(1, 'item note-a'), copy(2, 'item note-b'), ...many(MAX_COPIES, 'item note-a', 'item note-b').slice(2)]
    expect(copiesToRemove(copies)).toEqual([fileAt(1)])
  })

  it('never hold a copy that cannot be read, because it may hold anything', () => {
    const copies = [copy(1, undefined), ...many(MAX_COPIES, 'item note-a').slice(1)]
    expect(copiesToRemove(copies)).toEqual([fileAt(2)])
  })

  it('never hold the newest copy, also when it holds nothing', () => {
    const copies = [...many(MAX_COPIES - 1, 'item note-a').map((c) => ({ ...c, work: new Set([`item ${c.time}`]) })), copy(MAX_COPIES)]
    expect(copiesToRemove(copies)).toBeUndefined()
  })

  it('go by the time of the copy, not by the order of the list', () => {
    expect(copiesToRemove(many(MAX_COPIES, 'item note-a').toReversed())).toEqual([fileAt(1)])
  })

  it('go by the time of the copy, also when the names of the files run the other way', () => {
    const copies = many(MAX_COPIES, 'item note-a').map((c) => ({ ...c, base: `copy.${(MAX_COPIES - c.time).toString(16).padStart(16, '0')}.json` }))
    expect(copiesToRemove(copies)).toEqual([copies[0]!.base])
  })

  it('are none when too few copies can go, so nothing is removed and the save waits', () => {
    const unique = Array.from({ length: MAX_COPIES }, (_, i) => copy(i + 1, `item note-${i}`))
    expect(copiesToRemove(unique)).toBeUndefined()
    expect(copiesToRemove(Array.from({ length: MAX_COPIES }, (_, i) => copy(i + 1, undefined)))).toBeUndefined()
  })
})

describe('a full folder lets the oldest copy go only when newer copies of its board hold the same value of all it holds', () => {
  const note = (id: string, text = 'words') => ({ id, kind: 'note', text, target: { type: 'board' } })
  /** A layer of the board `shop` as Anatomy writes it, with these fields. */
  const layer = (fields: Record<string, unknown> = {}) => JSON.stringify({ ...emptyLayer('shop'), ...fields }, null, 2)
  /** Whether the oldest copy of a full folder goes, when it holds `old` and every newer copy holds `newer`. */
  const goes = (old: string, newer: string) => {
    const copies = [
      { base: 'copy.old.json', time: 1, work: workIn(old) },
      ...Array.from({ length: MAX_COPIES - 1 }, (_, i) => ({ base: `copy.${i}.json`, time: i + 2, work: workIn(newer) })),
    ]
    return copiesToRemove(copies)?.includes('copy.old.json') ?? false
  }

  it('goes when newer copies hold the same, whatever the order of the keys and the spacing', () => {
    const old = layer({ notes: [note('note-1')], positions: { payout: { x: 1, y: 2 } } })
    const same = JSON.stringify({
      ...JSON.parse(old),
      positions: { payout: { y: 2, x: 1 } },
      notes: [{ target: { type: 'board' }, text: 'words', kind: 'note', id: 'note-1' }],
    })
    expect(goes(old, same)).toBe(true)
  })

  it('goes when the newer copies hold its work spread over several of them', () => {
    const copies = [
      { base: 'copy.old.json', time: 1, work: workIn(layer({ notes: [note('note-1'), note('note-2')] })) },
      { base: 'copy.one.json', time: 2, work: workIn(layer({ notes: [note('note-1')] })) },
      ...Array.from({ length: MAX_COPIES - 2 }, (_, i) => ({ base: `copy.${i}.json`, time: i + 3, work: workIn(layer({ notes: [note('note-2')] })) })),
    ]
    expect(copiesToRemove(copies)).toContain('copy.old.json')
  })

  it.each([
    ['the words of a note', layer({ notes: [note('note-1', 'important')] }), layer({ notes: [note('note-1', 'old')] })],
    [
      'a note that is on the map, not in the archive',
      layer({ notes: [note('note-1')] }),
      layer({ archive: [{ type: 'note', item: note('note-1'), archivedAt: '2026-01-01T00:00:00.000Z' }] }),
    ],
    [
      'a note that is in the archive, not on the map',
      layer({ archive: [{ type: 'note', item: note('note-1'), archivedAt: '2026-01-01T00:00:00.000Z' }] }),
      layer({ notes: [note('note-1')] }),
    ],
    ['the place of a card', layer({ positions: { payout: { x: 10, y: 20 } } }), layer({ positions: { payout: { x: 30, y: 20 } } })],
    ['the size of a card', layer({ sizes: { payout: { width: 300, height: 200 } } }), layer({ sizes: { payout: { width: 300, height: 120 } } })],
    [
      'what an arrow sticks to',
      layer({ arrows: { 'mark-1': { to: { type: 'component', id: 'payout' } } } }),
      layer({ arrows: { 'mark-1': { to: { type: 'component', id: 'refund' } } } }),
    ],
    [
      'the box that a note is about',
      layer({ groupNotes: { 'note-1': { id: 'screens', fingerprint: 'a' } } }),
      layer({ groupNotes: { 'note-1': { id: 'storage', fingerprint: 'a' } } }),
    ],
    ['a kept answer', layer({ kept: ['note-1'] }), layer({ kept: ['note-2'] })],
    ['the reviewed state', layer({ reviewed: { revision: 3 } }), layer({ reviewed: { revision: 2 } })],
    ['a reviewed state that newer copies lack', layer({ reviewed: { revision: 3 } }), layer()],
    [
      'an answer of the agent',
      layer({ answers: [{ id: 'note-1', response: { text: 'Yes.' } }] }),
      layer({ answers: [{ id: 'note-1', response: { text: 'No.' } }] }),
    ],
    [
      'the places of the drawn map',
      layer({ placed: { payout: { x: 1, y: 2, width: 3, height: 4 } } }),
      layer({ placed: { payout: { x: 9, y: 2, width: 3, height: 4 } } }),
    ],
    ['what was sent', layer({ sent: { at: 'a' } }), layer({ sent: { at: 'b' } })],
    ['the stamp of the layout', layer({ laidOut: 'one' }), layer({ laidOut: 'two' })],
  ])('stays when newer copies hold another value of %s', (_, old, newer) => {
    expect(goes(old, newer)).toBe(false)
  })

  it('stays when only copies of another board hold the same work', () => {
    const work = { notes: [note('note-1')], positions: { payout: { x: 1, y: 2 } } }
    expect(goes(layer(work), JSON.stringify({ ...JSON.parse(layer(work)), boardId: 'other' }))).toBe(false)
  })

  it.each([
    ['text that is not JSON', 'not json'],
    ['JSON that is not a layer', JSON.stringify({ notes: [] })],
    ['a damaged layer with a field it does not know', layer({ notess: [note('note-1')] })],
    ['a layer of a newer Anatomy, with a field this one does not know', layer({ pins: [{ id: 'pin-1' }] })],
    ['a layer of a newer format', JSON.stringify({ ...JSON.parse(layer()), schemaVersion: LAYER_VERSION + 1 })],
    ['an overlay of the first format', JSON.stringify({ format: 'anatomy-layer', schemaVersion: 1, boardId: 'shop', manualLinks: [] })],
    ['a layer without its format', JSON.stringify({ ...JSON.parse(layer()), format: undefined })],
    ['a layer whose board ID is not text', JSON.stringify({ ...JSON.parse(layer()), boardId: 7 })],
    ['a list that is not one', layer({ notes: {} })],
    ['places that are not an object', layer({ positions: [] })],
    ['a value that is not an object', JSON.stringify([])],
    ['null', 'null'],
  ])('stays when it is %s, because it may hold anything', (_, old) => {
    expect(workIn(old)).toBeUndefined()
    expect(goes(old, layer())).toBe(false)
  })

  it('reads every field of a layer that Anatomy writes', () => {
    // Version 2 also held links, proposals and moved ends.
    expect(new Set(LAYER_KEYS)).toEqual(new Set([...Object.keys(layerSchema.shape), 'links', 'proposals', 'reconnects']))
    const full = layer({
      links: [],
      proposals: [],
      reconnects: [],
      placed: {},
      arrows: {},
      groupNotes: {},
      sent: { at: 'a' },
      reviewed: { revision: 1 },
      laidOut: 'one',
    })
    expect(Object.keys(JSON.parse(full) as object).toSorted()).toEqual([...LAYER_KEYS].toSorted())
    expect(workIn(full)).toBeDefined()
    expect(goes(full, full)).toBe(true)
  })

  it('lets a copy that version 2 wrote go like any other, when newer copies hold the same values', () => {
    const old = JSON.stringify({ ...JSON.parse(layer({ notes: [note('note-1')] })), schemaVersion: 2, links: [], proposals: [] })
    expect(goes(old, layer({ notes: [note('note-1')] }))).toBe(true)
    expect(goes(old, layer())).toBe(false)
  })

  it('takes only its own fields, never one that an object inherits', () => {
    const inherited = `{"__proto__":${layer({ notes: [note('note-1')] })}}`
    expect(workIn(inherited)).toBeUndefined()
  })
})
