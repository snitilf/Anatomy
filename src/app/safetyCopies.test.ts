import { describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { parseBoard } from '../board/validate'
import { emptyLayer, serializeLayer, type Layer } from '../layer/model'
import type { SafetyCopies, SafetyCopy } from '../workspace/folder'
import { findOffer, offerNotice, offerOrder, wasDismissed, rememberDismissed } from './safetyCopies'

const parsed = parseBoard(refundRaw)
if (!parsed.ok) throw new Error('The fixture board is not valid.')
const board = parsed.board
const at = '2026-01-01T00:00:00.000Z'
const withNote = (text: string, boardId = board.id): Layer => ({
  ...emptyLayer(boardId),
  notes: [{ id: 'note-abcdef', kind: 'note', text, target: { type: 'board' }, targetFingerprint: 'x', createdAt: at, updatedAt: at }],
})

let next = 0
function copy(here: boolean, savedAt: string, folder = here ? '/home/me/shop' : '/home/me/shop-main'): SafetyCopy {
  next += 1
  return { id: String(next).padStart(32, '0'), folder, here, savedAt: new Date(savedAt), items: 1 }
}

describe('offerOrder', () => {
  it('puts the copies of this folder first, newest first, then the other folders, newest first', () => {
    const oldHere = copy(true, '2026-01-01T10:00:00Z')
    const newHere = copy(true, '2026-01-02T10:00:00Z')
    const oldThere = copy(false, '2026-01-03T10:00:00Z', '/a')
    const newThere = copy(false, '2026-01-04T10:00:00Z', '/b')
    expect(offerOrder([oldThere, oldHere, newThere, newHere])).toEqual([newHere, oldHere, newThere, oldThere])
  })

  it('offers the newest of several other folders when this folder has none', () => {
    const a = copy(false, '2026-01-01T10:00:00Z', '/a')
    const b = copy(false, '2026-01-05T10:00:00Z', '/b')
    const c = copy(false, '2026-01-03T10:00:00Z', '/c')
    expect(offerOrder([a, b, c])[0]).toBe(b)
  })

  it('offers nothing without copies, and leaves out copies with no items', () => {
    expect(offerOrder([])).toEqual([])
    expect(offerOrder([{ ...copy(true, '2026-01-01T10:00:00Z'), items: 0 }])).toEqual([])
  })
})

describe('offerNotice', () => {
  it('says C1 with the date for a copy of this folder', () => {
    const found = copy(true, '2026-01-02T10:00:00Z')
    expect(offerNotice(found, () => 'the day')).toEqual({
      message: "Notes for this board were found in Anatomy's safety copies, from the day.",
      label: 'Bring them back',
    })
  })

  it('says C2 with the path for a copy of another folder', () => {
    expect(offerNotice(copy(false, '2026-01-02T10:00:00Z', '/home/me/shop-main'))).toEqual({
      message: 'Notes for this board exist in another folder: /home/me/shop-main.',
      label: 'Copy them here',
    })
  })

  it('shows no control characters or direction marks of a path', () => {
    const { message } = offerNotice(copy(false, '2026-01-02T10:00:00Z', '/home/me/\u001b[31mred\u202Eevil\u0007'))
    expect(message).toBe('Notes for this board exist in another folder: /home/me/[31mredevil.')
  })

  it('shows no Arabic letter mark of a path, which also turns the direction of text', () => {
    const { message } = offerNotice(copy(false, '2026-01-02T10:00:00Z', '/home/me/\u061Cshop'))
    expect(message).toBe('Notes for this board exist in another folder: /home/me/shop.')
  })

  it('formats the date in the language of the browser by default', () => {
    const found = copy(true, '2026-01-02T10:00:00Z')
    const day = found.savedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    expect(offerNotice(found).message).toBe(`Notes for this board were found in Anatomy's safety copies, from ${day}.`)
  })
})

/** Copies that the server would list and read. */
function server(texts: Map<string, string | undefined>, listed: SafetyCopy[]): SafetyCopies & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    list: vi.fn(async () => listed),
    async read(boardId, id) {
      expect(boardId).toBe(board.id)
      reads.push(id)
      return texts.get(id)
    },
  }
}

describe('findOffer', () => {
  it('reads the copy that comes first, and gives its layer', async () => {
    const found = copy(true, '2026-01-02T10:00:00Z')
    const copies = server(new Map([[found.id, serializeLayer(withNote('Kept in a copy'))]]), [found])
    const offer = await findOffer(copies, board)
    expect(offer?.copy).toBe(found)
    expect(offer?.layer.notes.map((n) => n.text)).toEqual(['Kept in a copy'])
  })

  it('does not offer a copy that is no layer, a layer of another board, or one with no work, and offers the next one', async () => {
    const broken = copy(true, '2026-01-05T10:00:00Z')
    const other = copy(true, '2026-01-04T10:00:00Z')
    const empty = copy(true, '2026-01-03T10:00:00Z')
    const gone = copy(true, '2026-01-02T10:00:00Z')
    const good = copy(false, '2026-01-01T10:00:00Z')
    const copies = server(
      new Map([
        [broken.id, '{ not json'],
        [other.id, serializeLayer(withNote('Of another board', 'other-board'))],
        [empty.id, serializeLayer(emptyLayer(board.id))],
        [gone.id, undefined],
        [good.id, serializeLayer(withNote('From the main checkout'))],
      ]),
      [broken, other, empty, gone, good],
    )
    const offer = await findOffer(copies, board)
    expect(offer?.copy).toBe(good)
    expect(copies.reads).toEqual([broken.id, other.id, empty.id, gone.id, good.id])
  })

  it('offers nothing when no copy is valid, and when the list fails', async () => {
    const broken = copy(true, '2026-01-05T10:00:00Z')
    expect(await findOffer(server(new Map([[broken.id, '[]']]), [broken]), board)).toBeUndefined()
    const failing: SafetyCopies = { list: async () => Promise.reject(new Error('busy')), read: async () => undefined }
    expect(await findOffer(failing, board)).toBeUndefined()
  })

  it('goes on with the next copy when one read fails', async () => {
    const first = copy(true, '2026-01-05T10:00:00Z')
    const second = copy(true, '2026-01-04T10:00:00Z')
    const copies: SafetyCopies = {
      list: async () => [first, second],
      read: async (_board, id) => (id === first.id ? Promise.reject(new Error('busy')) : serializeLayer(withNote('Second'))),
    }
    expect((await findOffer(copies, board))?.copy).toBe(second)
  })

  it('reads at most a few copies', async () => {
    const listed = Array.from({ length: 20 }, (_, i) => copy(false, `2026-01-${String(i + 1).padStart(2, '0')}T10:00:00Z`, `/f${i}`))
    const copies = server(new Map(), listed)
    expect(await findOffer(copies, board)).toBeUndefined()
    expect(copies.reads.length).toBeLessThanOrEqual(6)
  })
})

describe('a dismissed offer', () => {
  it('is remembered for one board in one folder', () => {
    const storage = new Map<string, string>()
    const tab = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) }
    expect(wasDismissed(tab, 'refund', '/home/me/shop')).toBe(false)
    rememberDismissed(tab, 'refund', '/home/me/shop')
    expect(wasDismissed(tab, 'refund', '/home/me/shop')).toBe(true)
    expect(wasDismissed(tab, 'refund', '/home/me/shop-main')).toBe(false)
    expect(wasDismissed(tab, 'other', '/home/me/shop')).toBe(false)
  })

  it('is not remembered where the tab store throws or holds something else', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    rememberDismissed(throwing, 'refund', '/x')
    expect(wasDismissed(throwing, 'refund', '/x')).toBe(false)
    expect(wasDismissed({ getItem: () => '{"a":1}', setItem: () => {} }, 'refund', '/x')).toBe(false)
  })
})
