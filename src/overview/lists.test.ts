import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { clone, everyBoard, urlShortenerBoard } from '../layer/testBoards'
import { madeOf, openGroups, ownCounts, refEntries, viewCounts } from './lists'

const boards = everyBoard()

/** A copy of the board where every part cites the same 40 files, and the first part has long names. */
function withReferences(board: Board, count: number): Board {
  const copy = clone(board)
  const references = Array.from({ length: count }, (_, i) => ({ label: `File ${i}`, path: `src/file-${i}.ts`, note: `Note ${i}` }))
  for (const c of copy.components) c.source = { kind: 'agent-explanation', references }
  return copy
}

describe('the lists of the Overview', () => {
  it('has examples to test on, from none to sixty parts', () => {
    const sizes = boards.map(([, b]) => b.components.length)
    expect(sizes).toContain(1)
    expect(sizes).toContain(60)
    expect(boards.length).toBeGreaterThan(10)
  })

  it('lists every item of every board exactly once under what it is about', () => {
    for (const [name, board] of boards) {
      const groups = openGroups(board)
      const ids = groups.flatMap((g) => g.items.map((i) => i.id))
      expect(ids.sort(), name).toEqual(board.items.map((i) => i.id).sort())
      for (const g of groups) {
        expect(g.items.length, `${name} ${g.key}`).toBeGreaterThan(0)
        if (g.target) for (const i of g.items) expect(i.about, name).toBe(g.target.id)
      }
    }
  })

  it('orders the groups: parts in the order of the board, then connections, then the rest', () => {
    for (const [name, board] of boards) {
      const rank = (key: string) => {
        const part = board.components.findIndex((c) => c.id === key)
        if (part >= 0) return part
        const link = board.relationships.findIndex((r) => r.id === key)
        return link >= 0 ? board.components.length + link : Number.MAX_SAFE_INTEGER
      }
      const ranks = openGroups(board).map((g) => rank(g.key))
      expect(ranks, name).toEqual([...ranks].sort((a, b) => a - b))
    }
  })

  it('lists every reference once, by its path or else its label, with everything that cites it', () => {
    for (const [name, board] of boards) {
      const entries = refEntries(board)
      const keys = entries.map((e) => e.key)
      expect(new Set(keys).size, name).toBe(keys.length)
      const cited = [...board.components, ...board.relationships].flatMap((x) => x.source.references.map((r) => r.path ?? r.label))
      expect([...new Set(cited)].sort(), name).toEqual([...keys].sort())
      for (const e of entries) {
        const holders = [...board.components, ...board.relationships].filter((x) => x.source.references.some((r) => (r.path ?? r.label) === e.key))
        expect(e.citedBy.map((c) => c.id).sort(), `${name} ${e.key}`).toEqual(holders.map((h) => h.id).sort())
      }
    }
  })

  it('counts in the list what each view lists', () => {
    for (const [name, board] of boards) {
      const counts = viewCounts(board)
      expect(counts.walks, name).toBe(board.scenarios.length)
      expect(counts.open, name).toBe(openGroups(board).reduce((n, g) => n + g.items.length, 0))
      expect(counts.refs, name).toBe(refEntries(board).length)
    }
  })

  it('says in the panel what the part or connection has of its own', () => {
    for (const [name, board] of boards) {
      const groups = new Map(openGroups(board).map((g) => [g.key, g.items.length]))
      const entries = refEntries(board)
      for (const x of [...board.components, ...board.relationships]) {
        const own = ownCounts(board, x.id)
        expect(own.open, `${name} ${x.id}`).toBe(groups.get(x.id) ?? 0)
        expect(own.refs, `${name} ${x.id}`).toBe(entries.filter((e) => e.citedBy.some((c) => c.id === x.id)).length)
      }
    }
  })

  it('handles a board with no open items, and one with 40 references', () => {
    const quiet = { ...clone(urlShortenerBoard()), items: [] }
    expect(openGroups(quiet)).toEqual([])
    expect(viewCounts(quiet).open).toBe(0)
    const heavy = withReferences(urlShortenerBoard(), 40)
    expect(refEntries(heavy)).toHaveLength(40)
    expect(viewCounts(heavy).refs).toBe(40)
    for (const c of heavy.components) expect(ownCounts(heavy, c.id).refs).toBe(40)
    expect(refEntries(heavy)[0]?.citedBy).toHaveLength(heavy.components.length)
  })

  it('puts an item about the whole board, or about something that is gone, in a last group', () => {
    const board = clone(urlShortenerBoard())
    board.items = [
      { id: 'whole', kind: 'question', text: 'About all of it?' },
      { id: 'gone', kind: 'unknown', text: 'About nothing.', about: 'no-such-part' },
    ]
    const groups = openGroups(board)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.target).toBeUndefined()
    expect(groups[0]?.items.map((i) => i.id)).toEqual(['whole', 'gone'])
  })

  it('says what every board is made of: each group in order with its parts, and each part once', () => {
    for (const [name, board] of boards) {
      const blocks = madeOf(board)
      expect(blocks.flatMap((b) => b.parts.map((p) => p.id)).sort(), name).toEqual(board.components.map((c) => c.id).sort())
      expect(
        blocks.slice(0, board.groups.length).map((b) => [b.name, b.description]),
        name,
      ).toEqual(board.groups.map((g) => [g.label, g.description]))
      // The rest is one block: the parts in no group, or all of them on a board with no groups.
      expect(blocks.length - board.groups.length, name).toBe(board.components.some((c) => c.group === undefined) || board.groups.length === 0 ? 1 : 0)
    }
  })

  it('names the parts that are in no group, and gives a board with no groups its parts alone', () => {
    const board = clone(urlShortenerBoard())
    delete board.components[0]!.group
    const rest = madeOf(board).at(-1)!
    expect([rest.name, rest.marker, rest.parts.map((p) => p.id)]).toEqual(['Not in a group', { form: 'ungrouped' }, [board.components[0]!.id]])
    board.groups = []
    for (const c of board.components) delete c.group
    expect(madeOf(board)).toEqual([{ key: 'parts', parts: board.components }])
  })

  it('keeps a very long name whole', () => {
    const board = clone(urlShortenerBoard())
    const long = 'A very long name of a part '.repeat(8).trim()
    board.components[0]!.label = long
    board.items = [{ id: 'q', kind: 'question', text: 'Why?', about: board.components[0]!.id }]
    expect(openGroups(board)[0]?.name).toBe(long)
  })
})
