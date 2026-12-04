import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { emptyLayer } from '../layer/model'
import { LESSON_IDS } from '../lessons/catalog'
import { allBoards, anatomyBoard, clone, urlShortenerBoard } from '../layer/testBoards'
import { briefBase, briefView, firstSentence, isCapped, isWaiting, needsOf, rowOfSelection, sectionEntries, sectionOfTab, startEntries } from './brief'
import type { BriefFilter } from './brief'

const lessons: ReadonlySet<string> = new Set(LESSON_IDS)
const open: BriefFilter = { query: '', undecided: false, between: undefined }

function base(board: Board) {
  return briefBase({ board, layer: emptyLayer(board.id), changes: undefined, lessons, yours: [], unsent: 0 })
}

/** The same board with its groups taken away: every part is loose. */
function withoutGroups(board: Board): Board {
  const b = clone(board)
  b.groups = []
  for (const c of b.components) delete c.group
  return b
}

describe('briefBase', () => {
  it('lists every part once, on every board', () => {
    for (const board of allBoards()) {
      const b = base(board)
      expect(b.groups.flatMap((g) => g.rows.map((r) => r.id)).sort()).toEqual(board.components.map((c) => c.id).sort())
      expect(b.total.parts).toBe(board.components.length)
    }
  })

  it('gives a board with no groups one flow of rows with no head', () => {
    const b = base(withoutGroups(anatomyBoard()))
    expect(b.hasGroups).toBe(false)
    expect(b.groups).toHaveLength(1)
    expect(b.groups[0]?.head).toBe(false)
    expect(b.groups[0]?.rows.length).toBe(b.total.parts)
  })

  it('gives each group of a board with groups a head and a marker', () => {
    const b = base(anatomyBoard())
    expect(b.hasGroups).toBe(true)
    expect(b.groups.every((g) => g.head)).toBe(true)
    expect(b.groups.some((g) => g.marker.form === 'group')).toBe(true)
  })

  it('draws a column of signals only when some part has one', () => {
    const board = withoutGroups(urlShortenerBoard())
    for (const c of board.components) delete c.lesson
    expect(base(board).signals).not.toContain('lesson')
    const b = base(anatomyBoard())
    expect(b.signals.includes('lesson')).toBe(b.groups.some((g) => g.rows.some((r) => r.lesson)))
  })
})

describe('briefView', () => {
  it('shows everything, and the same objects, when nothing is typed', () => {
    const b = base(anatomyBoard())
    const v = briefView(b, open)
    expect(v.filtered).toBe(false)
    expect(v.groups).toBe(b.groups)
    expect(v.shown).toEqual(b.total)
  })

  it('keeps the row objects that a query keeps, so a row that stays is not drawn again', () => {
    const b = base(anatomyBoard())
    const target = b.groups.flatMap((g) => g.rows)[0]
    expect(target).toBeDefined()
    const v = briefView(b, { ...open, query: target?.label ?? '' })
    const kept = v.groups.flatMap((g) => g.rows)
    expect(kept).toContain(target)
    expect(v.filtered).toBe(true)
    expect(v.shown.parts).toBe(kept.length)
  })

  it('narrows every list with the one query and counts what is left', () => {
    const b = base(urlShortenerBoard())
    const v = briefView(b, { ...open, query: 'zzzz-no-match' })
    expect(v.shown).toEqual({ parts: 0, connections: 0, questions: 0, yours: 0 })
    expect(v.filtered).toBe(true)
  })

  it('narrows Connections to a pair of ends', () => {
    const b = base(anatomyBoard())
    const first = b.source.conns[0]
    expect(first).toBeDefined()
    const [x, y] = first?.ends ?? ['', '']
    const v = briefView(b, { ...open, between: { a: x, b: y } })
    expect(v.connections.length).toBeGreaterThan(0)
    const endsOf = new Map(b.source.conns.map((r) => [r.id, r.ends] as const))
    expect(
      v.connections.every((c) => {
        const e = endsOf.get(c.id)
        return (e?.[0] === x && e[1] === y) || (e?.[0] === y && e[1] === x)
      }),
    ).toBe(true)
    expect(v.filtered).toBe(true)
  })
})

describe('sectionEntries', () => {
  it('lists the sections in reading order with the counts that the filter leaves', () => {
    const b = base(anatomyBoard())
    const all = sectionEntries(b, briefView(b, open))
    expect(all.map((s) => s.id)).toEqual(['start', 'parts', 'connections', 'open', 'yours', 'scope'].filter((id) => all.some((s) => s.id === id)))
    expect(all.find((s) => s.id === 'parts')?.count).toBe(b.total.parts)
    const none = sectionEntries(b, briefView(b, { ...open, query: 'zzzz-no-match' }))
    expect(none.find((s) => s.id === 'parts')?.absent).toBe(true)
    expect(none.find((s) => s.id === 'connections')?.absent).toBe(true)
  })

  it('takes away a section that has nothing in it, and never takes away Parts when nothing is filtered', () => {
    const board = clone(urlShortenerBoard())
    board.items = []
    board.scenarios = []
    const b = base(board)
    const entries = sectionEntries(b, briefView(b, open))
    expect(entries.find((s) => s.id === 'open')?.absent).toBe(true)
    // Yours stays: its section says what to do to fill it. Only a filter with no match takes it away.
    expect(entries.find((s) => s.id === 'yours')?.absent).toBe(false)
    expect(entries.find((s) => s.id === 'parts')?.absent).toBe(false)
    expect(sectionEntries(b, briefView(b, { ...open, query: 'zzzz-no-match' })).find((s) => s.id === 'yours')?.absent).toBe(true)
  })

  it('maps the old tab names to the sections', () => {
    expect(sectionOfTab('parts')).toBe('parts')
    expect(sectionOfTab('connections')).toBe('connections')
    expect(sectionOfTab('questions')).toBe('open')
    expect(sectionOfTab('yours')).toBe('yours')
  })
})

describe('startEntries', () => {
  it('puts the walkthroughs first, then the lessons, each with its own meta', () => {
    const board = anatomyBoard()
    const entries = startEntries(board)
    const kinds = entries.map((e) => e.kind)
    expect(kinds).toEqual([...kinds].sort((a, b) => (a === b ? 0 : a === 'walk' ? -1 : 1)))
    for (const e of entries.filter((x) => x.kind === 'walk')) expect(e.meta).toMatch(/^\d+ steps?$/)
    for (const e of entries.filter((x) => x.kind === 'lesson')) expect(e.meta).toMatch(/^on /)
  })
})

describe('needsOf', () => {
  it('counts the parts and connections that the agent proposed and the user has not decided', () => {
    const board = clone(urlShortenerBoard())
    const first = board.components[0]
    if (first) first.source = { ...first.source, kind: 'agent-proposal' }
    const needs = needsOf(board, emptyLayer(board.id), undefined)
    expect(needs.undecided).toBeGreaterThanOrEqual(1)
    expect(isWaiting(needs, 0)).toBe(true)
  })

  it('is not waiting when nothing waits', () => {
    const board = clone(urlShortenerBoard())
    for (const c of board.components) c.source = { ...c.source, kind: 'user-stated' }
    for (const r of board.relationships) r.source = { ...r.source, kind: 'user-stated' }
    expect(isWaiting(needsOf(board, emptyLayer(board.id), undefined), 0)).toBe(false)
    expect(isWaiting(needsOf(board, emptyLayer(board.id), undefined), 2)).toBe(true)
  })
})

describe('small rules', () => {
  it('shows a link that hides one item never, and one that hides two or more', () => {
    expect(isCapped(5, 4)).toBe(false)
    expect(isCapped(6, 4)).toBe(true)
    expect(isCapped(4, 4)).toBe(false)
  })

  it('takes the first sentence of a text', () => {
    expect(firstSentence('It sends mail. Then it waits.')).toBe('It sends mail.')
    expect(firstSentence('No full stop here')).toBe('No full stop here')
  })

  it('maps a selection from outside to a row of the page', () => {
    expect(rowOfSelection({ type: 'component', id: 'a' })).toBe('part:a')
    expect(rowOfSelection({ type: 'relationship', id: 'r' })).toBe('conn:r')
    expect(rowOfSelection({ type: 'board' })).toBeNull()
    expect(rowOfSelection(undefined)).toBeNull()
  })
})
