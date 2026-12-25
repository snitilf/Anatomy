import { beforeAll, describe, expect, it } from 'vitest'
import { loadBoardCode } from './boardCode'
import type { Board } from '../board/schema'
import { clone, refundBoard } from '../test/testBoards'
import { roundCounts, roundLine } from '../layer/round'
import { initialState, reducer, type Action, type AppState, type BoardProblemNotice } from './state'
import { tabTitle } from './tabTitle'

const now = new Date('2026-11-28T10:00:00.000Z')
const run = (state: AppState, ...actions: Action[]) => actions.reduce(reducer, state)
const open = (board: Board) => reducer(initialState, { type: 'boardOpened', board, warnings: [], now })

function next(board: Board, edit: (b: Board) => void = (b) => void (b.components[0]!.summary = 'A new summary.')): Board {
  const b = clone(board)
  b.revision += 1
  edit(b)
  return b
}

// The state works on an open board with the code of the board, which the app loads before a board opens.
beforeAll(async () => {
  await loadBoardCode()
})

describe('the notice for a new revision', () => {
  it('shows for a revision that brings answers and changes, and says them in the words of the round', () => {
    const board = refundBoard()
    let state = run(open(board), { type: 'noteAdded', kind: 'question', text: 'Why?', target: { type: 'board' }, id: 'note-aaaaaa', now })
    state = run(state, {
      type: 'feedbackSent',
      sent: { feedbackId: 'feedback-aaaaaa', baseRevision: 1, at: now.toISOString(), items: [{ id: 'note-aaaaaa', fingerprint: 'f' }] },
    })
    const revised = next(board, (b) => {
      b.components[0]!.summary = 'A new summary.'
      b.responses = { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: 'note-aaaaaa', status: 'answered', text: 'Because.', changed: [] }] }
    })
    state = run(state, { type: 'boardOpened', board: revised, warnings: [], previous: board, now })
    expect(state.revisionNotice).toBe(true)
    expect(roundLine(roundCounts(state.board, state.layer, state.changes))).toBe('1 new answer, 1 change')
  })

  it('stays until the user acts: Dismiss, Approve changes, or the next board', () => {
    const board = refundBoard()
    const revised = run(open(board), { type: 'boardOpened', board: next(board), warnings: [], previous: board, now })
    expect(revised.revisionNotice).toBeDefined()
    expect(run(revised, { type: 'revisionNoticeDismissed' }).revisionNotice).toBeUndefined()
    // The changes stay for the page of the notes when only the banner is dismissed.
    expect(run(revised, { type: 'revisionNoticeDismissed' }).changes).toBeDefined()
    expect(run(revised, { type: 'roundApproved' }).revisionNotice).toBeUndefined()
    expect(run(revised, { type: 'closed' }).revisionNotice).toBeUndefined()
    expect(run(revised, { type: 'select', selection: { type: 'board' } }).revisionNotice).toBe(revised.revisionNotice)
    // A later revision replaces it.
    const later = run(revised, { type: 'boardOpened', board: next(next(board), (b) => void (b.goal = 'A new goal.')), warnings: [], now })
    expect(later.revisionNotice).toBe(true)
    expect(roundLine(roundCounts(later.board, later.layer, later.changes))).toBe('2 changes')
  })

  it('is not made for a first open, or for a revision with nothing in it', () => {
    const board = refundBoard()
    expect(open(board).revisionNotice).toBeUndefined()
    const nothing = run(open(board), { type: 'boardOpened', board: next(board, () => {}), warnings: [], previous: board, now })
    expect(nothing.revisionNotice).toBeUndefined()
    expect(run(open(board), { type: 'boardOpened', board: refundBoard(), warnings: [], previous: board, now }).revisionNotice).toBeUndefined()
  })

  it('does not count the answers of a file with the same revision again', () => {
    const board = refundBoard()
    const again = clone(board)
    again.responses = { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: 'note-aaaaaa', status: 'answered', text: 'Because.', changed: [] }] }
    expect(run(open(board), { type: 'boardOpened', board: again, warnings: [], previous: board, now }).revisionNotice).toBeUndefined()
  })
})

describe('the problem with the latest file', () => {
  const problem: BoardProblemNotice = {
    kind: 'invalid',
    fileName: 'shop/.anatomy/board.json',
    errors: [{ path: 'components.0.label', message: 'is required' }],
  }

  it('is kept next to the board that stays open, and goes when the user dismisses it or a revision opens', () => {
    const board = refundBoard()
    const state = run(open(board), { type: 'boardProblem', problem })
    expect(state.board).toBe(open(board).board)
    expect(state.boardProblem).toEqual(problem)
    expect(run(state, { type: 'boardProblem', problem: undefined }).boardProblem).toBeUndefined()
    expect(run(state, { type: 'boardOpened', board: next(board), warnings: [], previous: board, now }).boardProblem).toBeUndefined()
    expect(run(state, { type: 'closed' }).boardProblem).toBeUndefined()
  })

  it('is ignored when no board is open, and a second identical problem changes nothing', () => {
    expect(reducer(initialState, { type: 'boardProblem', problem })).toBe(initialState)
    const state = run(open(refundBoard()), { type: 'boardProblem', problem })
    expect(reducer(state, { type: 'boardProblem', problem: { ...problem } })).toBe(state)
  })
})

describe('the title of the tab', () => {
  it('shows how many things wait, and is the plain name when none do', () => {
    expect(tabTitle('Anatomy', 0)).toBe('Anatomy')
    expect(tabTitle('Anatomy', 1)).toBe('(1) Anatomy')
    expect(tabTitle('Anatomy', 99)).toBe('(99) Anatomy')
    expect(tabTitle('Anatomy', 100)).toBe('(99+) Anatomy')
    expect(tabTitle('Anatomy', 12_000)).toBe('(99+) Anatomy')
  })
})
