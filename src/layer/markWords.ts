import type { Mark } from './model'

/** What the user calls each kind of mark: on the map, in the sidebar, in a delete toast, and in an exported image. */
export const MARK_WORDS: Record<Mark['kind'], string> = {
  stroke: 'Drawing',
  ellipse: 'Circle',
}

/** The words that stand for a mark in a list, the same in Yours and in Review: what the user said about it, else the name of its kind. */
export function markTitle(mark: Mark): string {
  return mark.note ?? MARK_WORDS[mark.kind]
}
