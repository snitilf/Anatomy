import { CARD_TEXT, nameLineCount, nameWordWidth } from '../layout/cards'
import type { Size } from '../layout/geometry'

/** Tenth steps, so a name keeps its size on screen with small discrete jumps. */
const STEP = 10

/** A title-only card draws its name at this size on screen, at most: the size of the line labels around it. */
export const TITLE_LEVEL_PX = 12
/** The line height of a title-only card's name, as a share of its font size. Matches `CardNode.module.css`. */
export const TITLE_LINE_HEIGHT = 17 / 13

/**
 * How much a card's name grows on the board at the title level: the largest tenth step, up to `TITLE_LEVEL_PX` on screen,
 * at which the whole name fits in the card, no word broken. A long name draws smaller and is never cut.
 */
export function titleScale(zoom: number, label: string, size: Size): number {
  const most = Math.floor((TITLE_LEVEL_PX / (CARD_TEXT.nameSize * Math.max(zoom, 0.01))) * STEP + 1e-6)
  const room = size.height - CARD_TEXT.padY * 2
  const widest = Math.max(...label.split(/\s+/).map((word) => nameWordWidth(word)))
  for (let step = most; step > STEP; step--) {
    const scale = step / STEP
    if (widest * scale > size.width - CARD_TEXT.padX * 2) continue
    if (nameLineCount(label, size.width, scale) * CARD_TEXT.nameSize * TITLE_LINE_HEIGHT * scale <= room) return scale
  }
  return 1
}
