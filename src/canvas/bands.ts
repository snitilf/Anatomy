import { GROUP_PADDING } from '../layout/groupArea'
import type { Rect } from '../layout/geometry'
import { textWidth } from './textMeasure'

/** The strip along the top of a group area that holds its name. Lines and labels keep out of it. */
export function groupBand(area: Rect): Rect {
  return { x: area.x, y: area.y, width: area.width, height: GROUP_PADDING.top }
}

/** Where the name of a group is drawn: 16px in from the sides, 12px down, one line. */
export function groupTitle(area: Rect & { label: string }): Rect {
  const room = Math.max(0, area.width - 32)
  return { x: area.x + 14, y: area.y + 8, width: Math.min(room, textWidth(area.label, 'title')) + 4, height: 24 }
}

/** The words of a group name start this far in from the left of its area, and the middle of their line is this far down. */
export const NAME_LEFT = 16
export const NAME_MIDDLE = 20
/** The name keeps this much room on the right of its area. */
const NAME_RIGHT = 16
/** The cutout under a name pads its words as it does under a line label: 4px left and right, 2px above and below. */
export const NAME_CUT_X = 4
const NAME_CUT_Y = 2
/** The height of a line of 12px words in the font: its content area. Paper Mono has 1.2 em of it, and the cutout keeps 1.22 so it is never short. */
const NAME_WORDS_HEIGHT = 12 * 1.22

/** The widest the words of a group name may be: the width of its area, less the room on each side. */
export function nameRoom(area: Rect): number {
  return Math.max(0, area.width - NAME_LEFT - NAME_RIGHT)
}

/**
 * The largest scale the name of a group is drawn at: it grows with the line labels as the map zooms out, but never past
 * the width of its area, so the scale never cuts it. A name too long for its area at full size is cut there, and stays so.
 */
export function nameScaleCap(area: Rect & { label: string }): number {
  const words = textWidth(area.label, 'title')
  if (words <= 0) return 1
  return Math.max(1, Math.floor((nameRoom(area) / words) * 100) / 100)
}

/** The words of a group name on their cutout, at the scale the line labels are drawn at. */
export function groupNameRect(area: Rect & { label: string }, scale: number): Rect {
  const s = Math.min(scale, nameScaleCap(area))
  const width = Math.min(textWidth(area.label, 'title') * s, nameRoom(area)) + NAME_CUT_X * 2
  const height = NAME_WORDS_HEIGHT * s + NAME_CUT_Y * 2
  return { x: area.x + NAME_LEFT - NAME_CUT_X, y: area.y + NAME_MIDDLE - height / 2, width, height }
}
