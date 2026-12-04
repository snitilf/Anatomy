import { describe, expect, it } from 'vitest'
import { copiesToRemove, MAX_COPIES, workIn, type KeptCopy } from './kept'

/** A kept copy, kept at `time`, that holds these parts of the user's work. Undefined: it cannot be read. */
const copy = (time: number, ...work: string[] | [undefined]): KeptCopy => ({
  file: `copy.${time.toString(16).padStart(16, '0')}.json`,
  time,
  work: work[0] === undefined && work.length === 1 ? undefined : new Set(work as string[]),
})
/** `count` copies kept at the times 1, 2, 3 and on, each holding these parts. */
const many = (count: number, ...work: string[]) => Array.from({ length: count }, (_, i) => copy(i + 1, ...work))
const fileAt = (time: number) => copy(time).file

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
    const copies = many(MAX_COPIES, 'item note-a').map((c) => ({ ...c, file: `copy.${(MAX_COPIES - c.time).toString(16).padStart(16, '0')}.json` }))
    expect(copiesToRemove(copies)).toEqual([copies[0]!.file])
  })

  it('are none when too few copies can go, so nothing is removed and the save waits', () => {
    const unique = Array.from({ length: MAX_COPIES }, (_, i) => copy(i + 1, `item note-${i}`))
    expect(copiesToRemove(unique)).toBeUndefined()
    expect(copiesToRemove(Array.from({ length: MAX_COPIES }, (_, i) => copy(i + 1, undefined)))).toBeUndefined()
  })
})

describe('the work in a kept copy', () => {
  const note = (id: string) => ({ id, kind: 'note', text: 'words' })

  it('is each item by its ID, on the map or in the archive, each moved or resized card, and each kept answer', () => {
    const text = JSON.stringify({
      boardId: 'shop',
      notes: [note('note-a')],
      links: [{ id: 'link-a' }],
      marks: [{ id: 'mark-a' }],
      proposals: [{ id: 'proposal-a' }],
      reconnects: [{ id: 'reconnect-a' }],
      archive: [{ type: 'note', item: note('note-b') }],
      positions: { 'refund-request': { x: 1, y: 2 } },
      sizes: { payout: { width: 1, height: 2 } },
      kept: ['note-a'],
      placed: { 'refund-request': { x: 1, y: 2, width: 3, height: 4 } },
      answers: [{ id: 'note-a' }],
    })
    expect(workIn(text)).toEqual(
      new Set([
        'item note-a',
        'item link-a',
        'item mark-a',
        'item proposal-a',
        'item reconnect-a',
        'item note-b',
        'card at refund-request',
        'card size payout',
        'kept note-a',
      ]),
    )
  })

  it('is the same item when it moved to the archive', () => {
    expect(workIn(JSON.stringify({ archive: [{ type: 'note', item: note('note-a') }] }))).toEqual(workIn(JSON.stringify({ notes: [note('note-a')] })))
  })

  it('is nothing for a layer with no work', () => {
    expect(workIn(JSON.stringify({ boardId: 'shop', notes: [] }))).toEqual(new Set())
  })

  it.each([
    ['text that is not JSON', 'not json'],
    ['a list that is not one', JSON.stringify({ notes: {} })],
    ['an item with no ID', JSON.stringify({ notes: [{ text: 'words' }] })],
    ['an ID that is not text', JSON.stringify({ notes: [{ id: 7 }] })],
    ['an archive entry with no item', JSON.stringify({ archive: [{ type: 'note' }] })],
    ['places that are not an object', JSON.stringify({ positions: [] })],
    ['kept answers that are not text', JSON.stringify({ kept: [1] })],
    ['a value that is not an object', JSON.stringify([])],
    ['null', 'null'],
  ])('cannot be read in %s', (_, text) => {
    expect(workIn(text)).toBeUndefined()
  })

  it('takes only its own fields, never one that an object inherits', () => {
    expect(workIn('{"__proto__":{"notes":[{"id":"note-a"}]}}')).toEqual(new Set())
  })
})
