import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { allBoards, clone, refundBoard, urlShortenerBoard } from '../layer/testBoards'
import { walkthroughStartIds, walkthroughStarts } from './starts'

const withSteps = (board: Board, steps: { highlight: string[] }[][]): Board => {
  const next = clone(board)
  next.scenarios = steps.map((list, i) => ({ id: `s${i}`, title: `Flow ${i}`, steps: list.map((s, n) => ({ caption: `Step ${n}`, highlight: s.highlight })) }))
  return next
}

describe('walkthroughStarts', () => {
  it('maps the part of the first step of each walkthrough to that walkthrough', () => {
    const starts = walkthroughStarts(refundBoard())
    expect(Object.fromEntries(starts)).toEqual({
      'refund-request': ['Approve and pay'],
      'payout-preview': ['Reject and stop'],
      'manager-approval': ['Edit, then approve again'],
      'payout-ledger': ['A repeated payout is blocked'],
    })
  })

  it('lists every walkthrough that starts at the same part, in board order', () => {
    const starts = walkthroughStarts(urlShortenerBoard())
    expect(starts.get('visitor-browser')).toEqual(['Open an existing short link', 'Open a short code that does not exist'])
    expect(starts.get('web-form')).toEqual(['Create a short link'])
  })

  it('starts at the first highlighted item, and at the source end of a connection', () => {
    const board = refundBoard()
    const first = withSteps(board, [[{ highlight: ['request-to-policy-check', 'payout-ledger'] }, { highlight: ['simulated-payout'] }]])
    expect(Object.fromEntries(walkthroughStarts(first))).toEqual({ 'refund-request': ['Flow 0'] })
  })

  it('has no start when the first step is about the whole board, or when the board has no walkthrough', () => {
    const board = refundBoard()
    expect(walkthroughStarts(withSteps(board, [[{ highlight: [] }, { highlight: ['policy-check'] }]])).size).toBe(0)
    expect(walkthroughStarts(withSteps(board, [])).size).toBe(0)
  })

  it('ignores an id that is not on the board and never starts at a part that does not exist', () => {
    const board = refundBoard()
    const ids = new Set(board.components.map((c) => c.id))
    for (const [id] of walkthroughStarts(withSteps(board, [[{ highlight: ['nothing-here'] }]]))) expect(ids.has(id)).toBe(true)
  })

  it('only ever names parts of the board, on every example', () => {
    for (const board of allBoards()) {
      const ids = new Set(board.components.map((c) => c.id))
      const starts = walkthroughStarts(board)
      for (const [id, titles] of starts) {
        expect(ids.has(id)).toBe(true)
        expect(titles.length).toBeGreaterThan(0)
      }
      expect([...starts.values()].flat().length).toBeLessThanOrEqual(board.scenarios.length)
    }
  })
})

describe('walkthroughStartIds', () => {
  it('lists the ids of the walkthroughs that start at each part, in board order, beside the titles', () => {
    const board = urlShortenerBoard()
    const ids = walkthroughStartIds(board)
    const byTitle = new Map(board.scenarios.map((s) => [s.title, s.id]))
    const titles = walkthroughStarts(board)
    expect([...ids.keys()]).toEqual([...titles.keys()])
    for (const [part, list] of titles) expect(ids.get(part)).toEqual(list.map((t) => byTitle.get(t)))
    expect(ids.get('visitor-browser')).toHaveLength(2)
  })
})
