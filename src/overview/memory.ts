/**
 * What the Overview page remembers while the map is in front: how far it was scrolled, the row it was left from,
 * and which groups were closed, and which table was in front. It lives for the session and belongs to one board.
 */
interface Memory {
  boardId: string
  scroll: number
  row: string | undefined
  closed: Set<string>
  /** The pair of groups or parts the Connections table is narrowed to, when a bundle on the map sent the user here. */
  between: { a: string; b: string } | undefined
  /** The table in front: parts, connections, or questions. */
  tab: 'parts' | 'connections' | 'questions'
  /** The page scrolls this row into view when it opens, once. */
  reveal: boolean
}

let memory: Memory = { boardId: '', scroll: 0, row: undefined, closed: new Set(), between: undefined, tab: 'parts', reveal: false }

export function overviewMemory(boardId: string): Memory {
  if (memory.boardId !== boardId) memory = { boardId, scroll: 0, row: undefined, closed: new Set(), between: undefined, tab: 'parts', reveal: false }
  return memory
}

/** Leaves the page to open at a row: the group of it open, the row focused and scrolled into view. */
export function revealRow(boardId: string, row: string, group?: string): void {
  const memory = overviewMemory(boardId)
  memory.row = row
  memory.reveal = true
  // The table that holds the row comes to the front, whole, so the row is there.
  memory.between = undefined
  memory.tab = row.startsWith('conn:') ? 'connections' : row.startsWith('question:') ? 'questions' : 'parts'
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

/** Leaves the page to open on the Connections table, narrowed to the connections between two bundle ends. */
export function showPair(boardId: string, a: string, b: string): void {
  const memory = overviewMemory(boardId)
  memory.between = { a, b }
  memory.tab = 'connections'
  memory.row = undefined
  memory.scroll = 0
  memory.reveal = false
}

const tabListeners = new Set<(tab: Memory['tab']) => void>()

/** Brings a table to the front, for the page that shows it. Another tab ends the narrowing to a pair, as the tab bar does. */
export function showOverviewTab(boardId: string, tab: Memory['tab']): void {
  const memory = overviewMemory(boardId)
  if (memory.tab !== tab) memory.between = undefined
  memory.tab = tab
  for (const listener of tabListeners) listener()
}

/** Calls `listener` after a command brought a table to the front, so the page reads the tab from memory. Returns the way to stop. */
export function onOverviewTab(listener: () => void): () => void {
  tabListeners.add(listener)
  return () => void tabListeners.delete(listener)
}
