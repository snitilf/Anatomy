import { CARD_TEXT, nameLineCount, nameWordWidth } from '../layout/cards'
import type { Size } from '../layout/geometry'

/** Tenth steps, so a name keeps its size on screen with small discrete jumps. */
const STEP = 10

/** A title-only card draws its name at this size on screen, at most: the size of the line labels around it. */
export const TITLE_LEVEL_PX = 12
/** What a title-only card keeps above and below its name: less than a full card does, so a long name draws larger and is not cut. */
export const TITLE_PAD = 4
/** The line height of a title-only card's name, as a share of its font size. Matches `CardNode.module.css`. */
export const TITLE_LINE_HEIGHT = 17 / 13

/**
 * How much a card's name grows on the board at the title level: the largest tenth step, up to `TITLE_LEVEL_PX` on screen,
 * at which the whole name fits in the card, no word broken. A long name draws smaller and is never cut.
 */
export function titleScale(zoom: number, label: string, size: Size): number {
  const most = Math.floor((TITLE_LEVEL_PX / (CARD_TEXT.nameSize * Math.max(zoom, 0.01))) * STEP + 1e-6)
  const room = size.height - TITLE_PAD * 2
  const widest = Math.max(...label.split(/\s+/).map((word) => nameWordWidth(word)))
  for (let step = most; step > STEP; step--) {
    const scale = step / STEP
    if (widest * scale > size.width - CARD_TEXT.padX * 2) continue
    if (nameLineCount(label, size.width, scale) * CARD_TEXT.nameSize * TITLE_LINE_HEIGHT * scale <= room) return scale
  }
  return 1
}

/** A name never draws smaller than this on screen at the full level. */
export const NAME_FLOOR_PX = 11

/**
 * How much a card's name grows on the board at the full level, so that it holds `NAME_FLOOR_PX` on screen: the smallest tenth
 * step that does. The name keeps its lines, so the card stays as tall as its text, and a name that would wrap more keeps its size.
 */
export function nameScale(zoom: number, label: string, size: Size): number {
  const scale = Math.ceil((NAME_FLOOR_PX / (CARD_TEXT.nameSize * Math.max(zoom, 0.01))) * STEP - 1e-6) / STEP
  if (scale <= 1) return 1
  const widest = Math.max(...label.split(/\s+/).map((word) => nameWordWidth(word)))
  if (widest * scale > size.width - CARD_TEXT.padX * 2) return 1
  return nameLineCount(label, size.width, scale) === nameLineCount(label, size.width) ? scale : 1
}
