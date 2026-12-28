import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import example from '../../e2e/fixtures/anatomy.board.json'
import { board as boardSchema, type Board } from '../board/schema'
import { emptyLayer, type Layer } from '../layer/model'
import { storedLayer } from '../layer/stored'
import { openStore, StorageError } from '../workspace/db'
import { draftScope, writeDraft } from '../workspace/drafts'
import { keepsWork, leaveLocalhost, listBoards, wayFromLocalhost } from './localhost'

const EXAMPLE = boardSchema.parse(example)
const OWN: Board = { ...EXAMPLE, id: 'refund-approval' }

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  window.localStorage.clear()
  document.head.innerHTML = `<meta name="anatomy-bridge" content="${'a'.repeat(64)}">`
})

const page = (href: string) => ({ href, replace: vi.fn<(url: string | URL) => void>() })

/** Words in the field for a note that the user did not add. */
const typed = ({ id }: Board) =>
  writeDraft(draftScope(undefined, id), { key: 'note-typed0000', at: 1, kind: 'note', target: { type: 'board' }, text: 'Half a thought' })

describe('a page at localhost', () => {
  it('moves to 127.0.0.1 with its port, path, query, and ticket', async () => {
    const at = page('http://localhost:4173/?a=1#open=0123456789abcdef0123456789abcdef')
    expect(await leaveLocalhost(at, async () => false)).toBe(true)
    expect(at.replace).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:4173/?a=1#open=0123456789abcdef0123456789abcdef')
    expect(wayFromLocalhost()).toBeUndefined()
  })

  it('stays when the browser keeps work there, and knows the way on', async () => {
    const at = page('http://localhost:4173/#open=0123456789abcdef0123456789abcdef')
    expect(await leaveLocalhost(at, async () => true)).toBe(false)
    expect(at.replace).not.toHaveBeenCalled()
    expect(wayFromLocalhost()).toBe('http://127.0.0.1:4173/#open=0123456789abcdef0123456789abcdef')
  })

  it('is left alone at any other address, and without a server of the command', async () => {
    const keeps = vi.fn(async () => false)
    for (const href of ['http://127.0.0.1:4173/', 'https://snitilf.github.io/Anatomy/', 'http://localhost.example:4173/']) {
      expect(await leaveLocalhost(page(href), keeps)).toBe(false)
    }
    document.head.innerHTML = ''
    expect(await leaveLocalhost(page('http://localhost:8000/'), keeps)).toBe(false)
    expect(keeps).not.toHaveBeenCalled()
  })
})

/** The store of the address, with this board and its layer. */
async function keeping(board: Board, layer?: unknown) {
  const store = await openStore()
  await store.saveBoard(board)
  if (layer !== undefined) await store.saveLayer(storedLayer({ ...(layer as Layer), boardId: board.id }))
  store.close()
}

const layer = (work: object) => ({ ...emptyLayer(EXAMPLE.id), ...work })

describe('the work that a browser keeps at an address', () => {
  it('is none when the store is empty', async () => {
    expect(await keepsWork()).toBe(false)
  })

  it('is none for an example that was only looked at', async () => {
    await keeping(EXAMPLE, layer({ reviewed: EXAMPLE, placed: { 'feedback-file': { x: 0, y: 0, width: 1, height: 1 } } }))
    expect(await keepsWork()).toBe(false)
  })

  it.each([
    ['a note', { notes: [{}] }],
    ['a mark', { marks: [{}] }],
    ['a card that was moved', { positions: { 'feedback-file': { x: 1, y: 2 } } }],
    ['a card that was resized', { sizes: { 'feedback-file': { width: 1, height: 2 } } }],
    ['an answered item', { archive: [{}] }],
    ['a link of an older version', { links: [{}] }],
    ['a link of the first version', { manualLinks: [{}] }],
    ['a part that an older version let the user add', { proposals: [{}] }],
    ['a connection that an older version let the user move', { reconnects: [{}] }],
  ])('is %s on an example', async (_, work) => {
    await keeping(EXAMPLE, layer(work))
    expect(await keepsWork()).toBe(true)
  })

  it('is words on an example that were typed and not added', async () => {
    await keeping(EXAMPLE, layer({}))
    typed(EXAMPLE)
    expect(await keepsWork()).toBe(true)
  })

  it('is a board that is no example, with or without notes', async () => {
    await keeping(OWN)
    expect(await keepsWork()).toBe(true)
  })

  it('may be anything when a layer is no layer', async () => {
    const store = await openStore()
    await store.saveBoard(EXAMPLE)
    store.close()
    const open = async () => ({ ...(await openStore()), loadBoard: async () => ({ board: EXAMPLE, layer: 'text' }) })
    expect(await keepsWork(open)).toBe(true)
  })

  it('is none where the browser has no storage, and may be there when the storage fails', async () => {
    const failing = (kind: 'unavailable' | 'blocked' | 'failed') => async () => Promise.reject(new StorageError(kind, 'no'))
    expect(await keepsWork(failing('unavailable'))).toBe(false)
    expect(await keepsWork(failing('blocked'))).toBe(true)
    expect(await keepsWork(failing('failed'))).toBe(true)
  })
})

describe('the boards that are listed', () => {
  const listed = async () => {
    const store = await openStore()
    const ids = (await listBoards(store)).map(({ id }) => id)
    store.close()
    return ids
  }

  it('leave out an example of before that was only looked at', async () => {
    await keeping(EXAMPLE, layer({}))
    await keeping(OWN)
    expect(await listed()).toEqual([OWN.id])
  })

  it('hold an example of before with a note on it, since no card opens it', async () => {
    await keeping(EXAMPLE, layer({ positions: { canvas: { x: 1, y: 2 } } }))
    expect(await listed()).toEqual([EXAMPLE.id])
  })

  it('hold an example of before with words on it that were typed and not added', async () => {
    await keeping(EXAMPLE, layer({}))
    typed(EXAMPLE)
    expect(await listed()).toEqual([EXAMPLE.id])
  })
})
