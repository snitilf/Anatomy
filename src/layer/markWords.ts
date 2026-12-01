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
