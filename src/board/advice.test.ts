import { describe, expect, it } from 'vitest'
import { baseBoard } from '../cli/corpus'
import { boardAdvice, feedbackAdvice, firstBoardAdvice, readFeedback, titleAdvice, type FeedbackSummary } from './advice'
import { parseBoard } from './validate'
import type { Board } from './schema'
import type { LooseJson } from '../util/json.ts'

// Every realistic board in the repository. The two stress fixtures are left out: one is invalid on purpose, and one
// has a lone card on purpose.
const examples = import.meta.glob(
  ['../examples/*.board.json', '../../eval/tasks/*/board.json', '../../e2e/fixtures/*.board.json', '!**/many-errors.board.json', '!**/worst-text.board.json'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
) as Record<string, string>

function board(change: (b: LooseJson) => void = () => {}): Board {
  const data = baseBoard()
  change(data)
  const result = parseBoard(JSON.stringify(data))
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.board
}

const feedback = (extra: Partial<FeedbackSummary> = {}): FeedbackSummary => ({
  id: 'feedback-a',
  boardId: 'shop',
  baseRevision: 3,
  items: ['note-1', 'note-2'],
  withdrawn: ['note-0'],
  ...extra,
})

const advice = (b: Board, f?: FeedbackSummary | 'unreadable') => [...feedbackAdvice(b, f), ...boardAdvice(b)]
const codes = (b: Board, f?: FeedbackSummary | 'unreadable') => advice(b, f).map((p) => p.code)

describe('boardAdvice on real boards', () => {
  it.each(Object.entries(examples))('stays quiet on %s', (_path, text) => {
    const result = parseBoard(text)
    expect(result.ok && boardAdvice(result.board)).toEqual([])
  })

  it('stays quiet on the base board of the corpus', () => {
    expect(boardAdvice(board())).toEqual([])
  })
})

describe('boardAdvice rules', () => {
  it('flags a part with no connection, but not a board with one part', () => {
    const lonely = board((b) => b.components.push({ id: 'mailer', label: 'Mailer', summary: 'Sends mail.', source: { kind: 'agent-proposal' } }))
    expect(boardAdvice(lonely)).toEqual([{ path: 'components[6]', code: 'unconnected', message: 'Component "mailer" has no connection.' }])
    const single = board((b) => {
      b.components = [b.components[0]]
      b.relationships = []
      b.items = []
      b.scenarios = []
    })
    expect(boardAdvice(single)).toEqual([])
  })

  it('flags words that promise a guarantee in claims, once per field', () => {
    const b = board((d) => {
      d.goal = 'Show why checkout never fails and is foolproof.'
      d.scenarios[0].steps[1].caption = 'The bulletproof API checks the order.'
      d.items[0].text = 'Is delivery guaranteed?'
    })
    expect(boardAdvice(b).map((p) => [p.path, p.code])).toEqual([
      ['goal', 'guarantee'],
      ['scenarios[0].steps[1].caption', 'guarantee'],
    ])
  })

  it('leaves common words alone', () => {
    const b = board((d) => {
      d.goal = 'The API always answers over a secure connection, with a guaranteed-free trial of guarantees-api.'
      d.components[2].summary = 'TCP guarantees the order of the bytes, so the API reads them as sent.'
    })
    expect(codes(b)).toEqual([])
  })

  it('flags an adopted answer with no changed IDs, since the mark then stays on the map', () => {
    const b = board((d) => (d.responses = { respondsTo: 'feedback-old', items: [{ feedbackId: 'n', status: 'adopted', text: 'Done.' }] }))
    expect(codes(b)).toEqual(['adopted-without-changes'])
  })
})

describe('boardAdvice with a feedback file', () => {
  const answer = (feedbackId: string) => ({ feedbackId, status: 'answered', text: 'Yes.' })

  it('accepts a revision that answers every item', () => {
    const b = board((d) => {
      d.revision = 4
      d.responses = { respondsTo: 'feedback-a', items: [answer('note-1'), answer('note-2')] }
    })
    expect(codes(b, feedback())).toEqual([])
  })

  it('stays quiet before the agent writes the next revision', () => {
    expect(codes(board(), feedback())).toEqual([])
  })

  it('flags the next revision when it does not answer the feedback', () => {
    expect(
      codes(
        board((d) => (d.revision = 4)),
        feedback(),
      ),
    ).toEqual(['responds-to-other'])
  })

  it('stays quiet on a later revision without answers, because Anatomy keeps the answers it received', () => {
    expect(
      codes(
        board((d) => (d.revision = 6)),
        feedback(),
      ),
    ).toEqual([])
  })

  it('flags answers to an older feedback file', () => {
    const b = board((d) => {
      d.revision = 6
      d.responses = { respondsTo: 'feedback-old', items: [answer('note-1')] }
    })
    expect(advice(b, feedback())).toEqual([
      expect.objectContaining({
        path: 'responses.respondsTo',
        code: 'responds-to-other',
        hint: 'Set responses.respondsTo to "feedback-a" and answer every item.',
      }),
    ])
  })

  it('flags a missing answer, an unknown item, a withdrawn item, and a revision that did not rise', () => {
    const b = board((d) => (d.responses = { respondsTo: 'feedback-a', items: [answer('note-1'), answer('note-0'), answer('nte-1')] }))
    expect(advice(b, feedback())).toEqual([
      expect.objectContaining({ path: 'revision', code: 'revision-not-raised', hint: 'Set revision to 4.' }),
      expect.objectContaining({ path: 'responses.items', code: 'unanswered-feedback', message: 'Feedback item "note-2" has no answer.' }),
      expect.objectContaining({ path: 'responses.items[1].feedbackId', code: 'withdrawn-answered' }),
      expect.objectContaining({ path: 'responses.items[2].feedbackId', code: 'unknown-feedback-item', hint: 'Did you mean "note-1"?' }),
    ])
  })

  it('ignores feedback for another board', () => {
    expect(
      codes(
        board((d) => (d.revision = 4)),
        feedback({ boardId: 'other' }),
      ),
    ).toEqual([])
  })

  it('says when the feedback file cannot be read', () => {
    expect(codes(board(), 'unreadable')).toEqual(['feedback-unreadable'])
  })
})

describe('readFeedback', () => {
  it('reads the IDs it needs', () => {
    const text = JSON.stringify({
      format: 'anatomy-feedback',
      schemaVersion: 1,
      id: 'f',
      boardId: 'b',
      baseRevision: 2,
      items: [{ id: 'a', type: 'note' }],
      withdrawn: ['z'],
    })
    expect(readFeedback(`﻿${text}`)).toEqual({ id: 'f', boardId: 'b', baseRevision: 2, items: ['a'], withdrawn: ['z'] })
  })

  it('rejects anything else', () => {
    expect(readFeedback('nope')).toBeUndefined()
    expect(readFeedback('null')).toBeUndefined()
    expect(readFeedback('{"format":"anatomy-board"}')).toBeUndefined()
    expect(readFeedback(JSON.stringify({ format: 'anatomy-feedback', id: 'f', boardId: 'b', baseRevision: 2, items: [{}] }))).toBeUndefined()
  })
})

describe('the notice for a first board with no recorded assumptions', () => {
  const first = (items: { id: string; kind: string; text: string }[]) =>
    board((b) => {
      b.revision = 1
      b.items = items
    })

  it('asks for assumptions and unknowns on a revision 1 board that has neither, and points to the ask topic', () => {
    const notice = firstBoardAdvice(first([{ id: 'q-1', kind: 'question', text: 'Who reads it?' }]))
    expect(notice).toHaveLength(1)
    expect(notice[0]).toMatchObject({ path: 'items', code: 'no-assumptions' })
    expect(`${notice[0]!.message} ${notice[0]!.hint}`).toMatch(/\bask\b/)
  })

  it('stays quiet when the board records an assumption or an unknown', () => {
    expect(firstBoardAdvice(first([{ id: 'a-1', kind: 'assumption', text: 'Only the web app.' }]))).toEqual([])
    expect(firstBoardAdvice(first([{ id: 'u-1', kind: 'unknown', text: 'The retry count.' }]))).toEqual([])
  })

  it('stays quiet on a later revision', () => {
    expect(firstBoardAdvice(board((b) => (b.items = []))).length).toBe(0)
  })

  it.each(Object.entries(examples))('stays quiet on %s when it is a first board with open items', (_path, text) => {
    const result = parseBoard(text)
    if (!result.ok || result.board.items.length === 0) return
    expect(firstBoardAdvice(result.board)).toEqual([])
  })
})

describe('the warning for a long title', () => {
  const titled = (title: string) => titleAdvice(board((b) => (b.title = title)))

  it('says how many words a title of more than six has, and where the detail goes', () => {
    expect(titled('Support desk: from a customer message to a closed ticket')).toEqual([
      {
        path: 'title',
        code: 'long-title',
        message: 'The title has 10 words, and the app cuts a long one.',
        hint: 'Use at most 6 words, and put the detail in "goal".',
      },
    ])
  })

  it('stays quiet up to six words, and a long title still opens', () => {
    expect(titled(' One two three four five six ')).toEqual([])
    expect(parseBoard(JSON.stringify({ ...board(), title: 'One two three four five six seven' })).ok).toBe(true)
  })

  it.each(Object.entries(examples).filter(([path]) => path.startsWith('../examples/')))('stays quiet on %s', (_path, text) => {
    const result = parseBoard(text)
    expect(result.ok && titleAdvice(result.board)).toEqual([])
  })
})
