import type { Mark } from './model'

/** What the user calls each kind of mark: on the map, in the sidebar, in a delete toast, and in an exported image. */
export const MARK_WORDS: Record<Mark['kind'], string> = {
  stroke: 'Drawing',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  arrow: 'Arrow',
  text: 'Text',
  sticky: 'Sticky note',
}

/**
 * The words that stand for a mark in a list, the same in Yours and in Review: the words of a text or a sticky note,
 * else what the user said about the mark, else the name of its kind.
 */
export function markTitle(mark: Mark): string {
  if (mark.kind === 'text' || mark.kind === 'sticky') return mark.text || MARK_WORDS[mark.kind]
  return mark.note ?? MARK_WORDS[mark.kind]
}
