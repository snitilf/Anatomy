import { describe, expect, it } from 'vitest'
import fortyText from '../../e2e/fixtures/forty-parts.board.json?raw'
import refundText from '../../e2e/fixtures/refund-approval.board.json?raw'
import urlText from '../../e2e/fixtures/url-shortener.board.json?raw'
import { parseBoard } from '../board/validate'
import type { Board } from '../board/schema'
import { buildFeedback, mapSceneOf } from './build'
import { markedLayer } from '../test/testLayers'

const load = (text: string): Board => {
  const r = parseBoard(text)
  if (!r.ok) throw new Error('fixture is invalid')
  return r.board
}
const boards: [string, Board][] = [
  ['refund-approval', load(refundText)],
  ['url-shortener', load(urlText)],
  ['forty-parts', load(fortyText)],
]

describe('buildFeedback output', () => {
  for (const [name, board] of boards) {
    it(`is the same as it was captured, on ${name}, with and without the map's scene`, async () => {
      const layer = markedLayer(board)
      const options = {
        id: 'feedback-golden',
        now: new Date('2026-05-02T09:00:00.000Z'),
      }
      const plain = buildFeedback(board, layer, options)
      expect(plain.feedback.items.length).toBeGreaterThan(8)
      expect(plain.fresh.length).toBe(plain.feedback.items.length)
      expect(plain.skipped).toEqual([{ id: 'mark-ring04', reason: 'touches-nothing' }])
      await expect(`${JSON.stringify(plain, null, 2)}\n`).toMatchFileSnapshot(`./golden/${name}.json`)
      expect(
        buildFeedback(board, layer, {
          ...options,
          scene: mapSceneOf(board, layer),
        }),
      ).toEqual(plain)
    })
  }
})
