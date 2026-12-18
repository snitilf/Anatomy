import 'fake-indexeddb/auto'
import type { Board } from '../board/schema'
import { openStore } from '../workspace/db'

/** Leaves a board in this browser as the one that was open last, so the page that renders next starts with it. */
export async function keepAsLast(text: string): Promise<void> {
  const board = JSON.parse(text) as Board
  const store = await openStore()
  await store.saveBoard(board)
  await store.setLastOpened({ mode: 'file', boardId: board.id })
  store.close()
}
