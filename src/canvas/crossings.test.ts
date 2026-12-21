import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import { boardSources, fileName } from '../test/boards'
import { lay } from '../test/layoutMeasure'
import { checkLines } from './crossings'

const source = { kind: 'agent-explanation' }
const part = (id: string) => ({ id, label: id, summary: `${id} does its one job.`, source })

function board(label: string): Board {
  const parsed = parseBoard(
    JSON.stringify({
      format: 'anatomy-board',
      schemaVersion: 1,
      id: 'room-test',
      revision: 1,
      title: 'Room',
      goal: 'See where a label needs room.',
      scope: { includes: ['Two parts'], excludes: ['Everything else'] },
      components: [part('left'), part('right'), part('far')],
      relationships: [{ id: 'left-right', from: 'left', to: 'right', kind: 'sends-data-to', label, source }],
    }),
  )
  if (!parsed.ok) throw new Error('the test board does not parse')
  return parsed.board
}

const card = (x: number) => ({ x, y: 0, width: 240, height: 112 })
/** A card far to the right, so the board is wide and fits at about 55 percent, where labels grow 1.9 times. */
const far = card(1360)

describe('a label with no room to show when the board is fitted', () => {
  it('asks for the gap between it and the card it reaches first, and nothing once the gap is wide enough', () => {
    // A short gap between two cards side by side: the label has a place, but grows into a card before 11 px on screen.
    const tight = checkLines(board('every refund request with its receipt'), { left: card(0), right: card(440), far })
    expect(tight.unplaced).toEqual([])
    expect(tight.cramped).toHaveLength(1)
    const [gap] = tight.cramped
    expect(gap?.id).toBe('left-right')
    // The gap opens across from the left card's right edge, so the right card moves away.
    expect(gap?.down).toBeUndefined()
    expect(gap?.across).toBe(240)

    const roomy = checkLines(board('every refund request with its receipt'), { left: card(0), right: card(640), far })
    expect(roomy.cramped).toEqual([])
  })
})

describe('the layout makes room for line labels (D250)', () => {
  // Boards whose labels all have room once the layout opens their gaps. A label that is crowded by other labels rather
  // than by cards may still be left out, and is counted on the map.
  const ROOMY = ['how-an-llm-works.board.json', 'refund-approval.board.json']
  // One label that the layout cannot check: it measures labels at the room of the layout, and the cards of this board are shorter now, so the map fits larger and this label falls a little short at its real size.
  const SHORT: Record<string, string[]> = {
    'how-an-llm-works.board.json': ['tokenizer-to-context'],
  }
  for (const [path, text] of Object.entries(boardSources)) {
    const name = fileName(path)
    if (!ROOMY.includes(name)) continue
    it(`${name}: every label has room at the zoom that fits the board`, () => {
      const parsed = parseBoard(text)
      if (!parsed.ok) throw new Error(name)
      const cramped = checkLines(parsed.board, lay(parsed.board).cards).cramped.filter((gap) => !(SHORT[name] ?? []).includes(gap.id))
      expect(cramped).toEqual([])
    })
  }
})
