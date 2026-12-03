import { describe, expect, it } from 'vitest'
import { share } from './share'

const was = { notes: [{ id: 'a', target: { type: 'board' } }, { id: 'b' }], positions: { x: { x: 1, y: 2 } }, kept: ['k'] }
const copy = () => structuredClone(was)

describe('share', () => {
  it('is the old value when the new one says the same, in any order of keys', () => {
    expect(share(was, copy())).toBe(was)
    expect(share(was, { kept: ['k'], positions: { x: { y: 2, x: 1 } }, notes: copy().notes })).toBe(was)
    expect(share<object>(was, { ...copy(), reviewed: undefined })).toBe(was)
    expect(share<object>({ ...was, reviewed: undefined }, copy())).toMatchObject(was)
  })

  it('keeps every part that did not change, and takes every one that did', () => {
    const now = { ...copy(), positions: { x: { x: 1, y: 3 } } }
    const out = share(was, now)
    expect(out).toEqual(now)
    expect(out.notes).toBe(was.notes)
    expect(out.positions).not.toBe(was.positions)
  })

  it('knows the items of a list by their ID', () => {
    const out = share(was, { ...copy(), notes: [{ id: 'new' }, ...copy().notes] })
    expect(out.notes.map((n) => n.id)).toEqual(['new', 'a', 'b'])
    expect(out.notes[1]).toBe(was.notes[0])
    expect(out.notes[2]).toBe(was.notes[1])
  })

  it('sees an item that went, one that changed places, and a key that went', () => {
    expect(share(was, { ...copy(), notes: [{ id: 'b' }] }).notes).toEqual([{ id: 'b' }])
    expect(share(was, { ...copy(), notes: copy().notes.toReversed() }).notes).toEqual(copy().notes.toReversed())
    expect(share<object>(was, { notes: copy().notes })).toEqual({ notes: was.notes })
    expect(share(was, { ...copy(), kept: [] }).kept).toEqual([])
  })
})
