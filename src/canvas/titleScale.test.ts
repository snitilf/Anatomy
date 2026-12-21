import { describe, expect, it } from 'vitest'
import { CARD_TEXT, contentSize, nameLineCount, nameWordWidth } from '../layout/cards'
import { everyBoard } from '../layer/testBoards'
import { FAR_ENTER, TITLE_ENTER, TITLE_EXIT } from './far'
import { TITLE_LEVEL_PX, TITLE_LINE_HEIGHT, titleScale } from './titleScale'

describe('the name of a title-only card', () => {
  const names = everyBoard().flatMap(([file, board]) => board.components.map((c) => ({ file, c, size: contentSize(c) })))

  it('draws a title-only card at 12 px on screen at most, and never smaller than the card text', () => {
    for (const zoom of [FAR_ENTER, 0.5, 0.55, 0.6, 0.65, 0.7, TITLE_ENTER, TITLE_EXIT - 0.001]) {
      for (const { c, size } of names) {
        const scale = titleScale(zoom, c.label, size)
        expect(scale).toBeGreaterThanOrEqual(1)
        if (scale > 1) expect(CARD_TEXT.nameSize * scale * zoom).toBeLessThanOrEqual(TITLE_LEVEL_PX + 1e-9)
      }
    }
  })

  it('draws a short name at 12 px on screen, as the line labels around it', () => {
    for (const zoom of [FAR_ENTER, 0.5, 0.6, 0.7]) {
      const onScreen = CARD_TEXT.nameSize * titleScale(zoom, 'Cache', { width: 240, height: 112 }) * zoom
      expect(onScreen).toBeGreaterThanOrEqual(TITLE_LEVEL_PX - 1.3)
      expect(onScreen).toBeLessThanOrEqual(TITLE_LEVEL_PX)
    }
  })

  it('holds the whole name inside the card at the title level, on every board, with no word broken', () => {
    for (const zoom of [FAR_ENTER, 0.5, 0.6, 0.7, TITLE_ENTER]) {
      for (const { file, c, size } of names) {
        const scale = titleScale(zoom, c.label, size)
        const where = `${file} ${c.id} at ${zoom}`
        const lines = nameLineCount(c.label, size.width, scale)
        if (scale > 1) {
          expect(lines * CARD_TEXT.nameSize * TITLE_LINE_HEIGHT * scale, where).toBeLessThanOrEqual(size.height - 2 * CARD_TEXT.padY)
          for (const word of c.label.split(/\s+/)) expect(nameWordWidth(word) * scale, where).toBeLessThanOrEqual(size.width - 2 * CARD_TEXT.padX)
        }
        // At its own size the card holds every line of the name, so a smaller zoom never needs a cut.
        expect(nameLineCount(c.label, size.width) * CARD_TEXT.nameLine, where).toBeLessThanOrEqual(size.height - 2 * CARD_TEXT.padY)
      }
    }
  })
})
