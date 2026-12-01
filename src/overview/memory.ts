/**
 * What the Overview page remembers while the map is in front: how far it was scrolled, the row it was left from,
 * and which groups were closed, and which table was in front. It lives for the session and belongs to one board.
 */
interface Memory {
  boardId: string
  scroll: number
  row: string | undefined
  closed: Set<string>
  /** Open pair rows of the Between list and the folded-away items of Open questions. Task O3 removes it. */
  expanded: Set<string>
  /** The table in front: parts, connections, or questions. */
  tab: 'parts' | 'connections' | 'questions'
  /** The page scrolls this row into view when it opens, once. */
  reveal: boolean
}

let memory: Memory = { boardId: '', scroll: 0, row: undefined, closed: new Set(), expanded: new Set(), tab: 'parts', reveal: false }

export function overviewMemory(boardId: string): Memory {
  if (memory.boardId !== boardId) memory = { boardId, scroll: 0, row: undefined, closed: new Set(), expanded: new Set(), tab: 'parts', reveal: false }
  return memory
}

/** Leaves the page to open at a row: the group of it open, the row focused and scrolled into view. */
export function revealRow(boardId: string, row: string, group?: string): void {
  const memory = overviewMemory(boardId)
  memory.row = row
  memory.reveal = true
  // The table that holds the row comes to the front.
  memory.tab = row.startsWith('conn:') || row.startsWith('between:') ? 'connections' : row.startsWith('question:') ? 'questions' : 'parts'
  if (group !== undefined) memory.closed.delete(group)
}

/** Notes how far the page of this board is scrolled. */
export function rememberScroll(boardId: string, scroll: number): void {
  overviewMemory(boardId).scroll = scroll
}

/** Notes the row that focus last sat in. */
export function rememberRow(boardId: string, row: string): void {
  overviewMemory(boardId).row = row
}
