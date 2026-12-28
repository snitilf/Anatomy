// Where the browser keeps drafts. It stands apart from `drafts.ts`, which reads them, because the page looks for drafts at start.

/** Where the drafts of one board are kept: by the folder, or the browser, and then by the board. */
export const draftScope = (place: string | undefined, board: string): string => `anatomy:draft:${encodeURIComponent(place ?? '')}/${board}/`

/** Whether the browser keeps any draft of a board, also one that this version cannot read. */
export function hasDrafts(scope: string): boolean {
  try {
    return Object.keys(window.localStorage).some((key) => key.startsWith(scope))
  } catch {
    // Storage that is blocked holds no drafts.
    return false
  }
}
