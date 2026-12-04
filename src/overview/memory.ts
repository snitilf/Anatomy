/**
 * What the Overview page remembers while the map is in front: how far it was scrolled, the row it was left from, which groups
 * were closed, and the list that a command asked for. It lives for the session and belongs to one board.
 */

/** The lists that the keys 1 to 4 bring to the front. */
export type OverviewTab = 'parts' | 'connections' | 'questions' | 'yours'

interface Memory {
  boardId: string
  scroll: number
  row: string | undefined
  closed: Set<string>
  /** The pair of groups or parts the Connections list is narrowed to, when a bundle on the map sent the user here. */
  between: { a: string; b: string } | undefined
  /** The list a command asked for last. */
  tab: OverviewTab
  /** A list was asked for and the page has not gone to it yet: it goes once, when it opens or at once when it is open. */
  asked: boolean
  /** The page scrolls to `row` and focuses it when it opens, once. */
  reveal: boolean
}

const fresh = (boardId: string): Memory => ({
  boardId,
  scroll: 0,
  row: undefined,
  closed: new Set(),
  between: undefined,
  tab: 'parts',
  asked: false,
  reveal: false,
})

let memory: Memory = fresh('')

export function overviewMemory(boardId: string): Memory {
  if (memory.boardId !== boardId) memory = fresh(boardId)
  return memory
}

/** Leaves the page to open at a row: the group of it open, the row focused and scrolled into view. */
export function revealRow(boardId: string, row: string, group?: string): void {
  const memory = overviewMemory(boardId)
  memory.row = row
  memory.reveal = true
  // The list that holds the row comes to the front, whole, so the row is there.
  memory.between = undefined
  memory.tab = row.startsWith('conn:') ? 'connections' : row.startsWith('q:') ? 'questions' : row.startsWith('yours:') ? 'yours' : 'parts'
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

/** Leaves the page to open on the Connections list, narrowed to the connections between two bundle ends. */
export function showPair(boardId: string, a: string, b: string): void {
  const memory = overviewMemory(boardId)
  memory.between = { a, b }
  memory.tab = 'connections'
  memory.asked = true
  memory.row = undefined
  memory.scroll = 0
  memory.reveal = false
}

const tabListeners = new Set<() => void>()

/** Brings a list to the front: the page goes to its section. Another list ends the narrowing to a pair. */
export function showOverviewTab(boardId: string, tab: OverviewTab): void {
  const memory = overviewMemory(boardId)
  if (memory.tab !== tab) memory.between = undefined
  memory.tab = tab
  memory.asked = true
  for (const listener of tabListeners) listener()
}

/** Calls `listener` after a command asked for a list, so the page reads it from memory. Returns the way to stop. */
export function onOverviewTab(listener: () => void): () => void {
  tabListeners.add(listener)
  return () => void tabListeners.delete(listener)
}

/** The list that was asked for while the page was not open, once. */
export function takeAsked(boardId: string): OverviewTab | undefined {
  const memory = overviewMemory(boardId)
  if (!memory.asked) return undefined
  memory.asked = false
  return memory.tab
}
