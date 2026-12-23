import { describe, expect, it } from 'vitest'
import { plannedConnections } from '../board/planned'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import { boardSources, fileName, generatedBoard, parsedBoard } from '../test/boards'
import { bundleWords } from './bundleWords'
import { assembleGraph, type EdgeData, GraphCache } from './buildGraph'
import { computeGeometry } from './mapGeometry'

import { bundleGroups } from './bundles'
import { lineWords } from './lineWords'

const boards: [string, Board][] = [
  ...Object.entries(boardSources).flatMap(([path, text]) => {
    const parsed = parseBoard(text)
    return parsed.ok ? [[fileName(path), parsed.board] as [string, Board]] : []
  }),
  ...[1, 2, 3, 4, 5, 6].map((seed) => [`generated ${seed}`, generatedBoard(seed)] as [string, Board]),
]

/** A count or a bare number is never a label. */
const COUNT_WORDS = /\b\d+ (links?|connections?)\b|^\s*\d+\s*$/

const isEdgeData = (data: unknown): data is EdgeData => typeof data === 'object' && data !== null && 'planned' in data && 'shown' in data

const pairKey = (from: string, to: string) => (from < to ? `${from}|${to}` : `${to}|${from}`)

/** A label is a connection's own name, or that name and ` +n`, where n is the number of other connections between the same two ends. */
function readsRight(board: Board, said: string, among: readonly string[]): boolean {
  const names = new Map(board.relationships.map((r) => [r.id, r.label]))
  return among.some((id) => said === names.get(id) || (among.length > 1 && said === `${names.get(id)} +${among.length - 1}`))
}

describe.each(boards)('the labels of %s', (_name, board) => {
  const words = lineWords(board)
  const byPair = new Map<string, string[]>()
  for (const r of board.relationships) byPair.set(pairKey(r.from, r.to), [...(byPair.get(pairKey(r.from, r.to)) ?? []), r.id])

  it('give every pair of parts one label, its own name or that name and the count of the others', () => {
    for (const ids of byPair.values()) {
      const drawn = ids.filter((id) => words.get(id) !== '')
      expect(drawn).toHaveLength(1)
      const said = words.get(drawn[0] as string) as string
      expect(readsRight(board, said, ids)).toBe(true)
      expect(said).toBe(
        ids.length > 1
          ? `${board.relationships.find((r) => r.id === drawn[0])!.label} +${ids.length - 1}`
          : board.relationships.find((r) => r.id === drawn[0])!.label,
      )
      expect(said).not.toMatch(COUNT_WORDS)
    }
  })

  it('give a bundle in the far view the same words for its connections', () => {
    for (const pair of bundleGroups(board)) {
      const { label } = bundleWords(board, pair)
      expect(readsRight(board, label, pair.connectionIds)).toBe(true)
      expect(label).not.toMatch(COUNT_WORDS)
    }
  })
})

describe.each(boards.filter(([name]) => name.endsWith('.board.json')))('the lines of %s', (_name, board) => {
  const { edges } = assembleGraph(board, {}, computeGeometry(board, {}), undefined, undefined, new Map(), new GraphCache())
  it('are dashed exactly when they are planned, and say what the labels say', () => {
    const planned = plannedConnections(board)
    const words = lineWords(board)
    for (const e of edges) {
      const data = e.data
      if (!isEdgeData(data)) throw new Error('an edge without its data')
      expect(data.planned, e.id).toBe(planned.has(e.id))
      expect(data.shown, e.id).toBe(words.get(e.id))
      // A line that draws no label is held back, and tells its own name on hover.
      if (data.shown === '') expect(data.labelHidden).toBe(true)
    }
  })
})

describe('which connection a pair names itself by', () => {
  const part = (id: string, kind = 'agent-explanation') => ({
    id,
    label: id.toUpperCase(),
    summary: 'A part.',
    source: { kind },
  })
  const line = (id: string, from: string, to: string, label: string, kind = 'agent-explanation') => ({
    id,
    from,
    to,
    kind: 'calls',
    label,
    source: { kind },
  })
  const make = (relationships: object[], components = [part('a'), part('b')]) => parsedBoard({ groups: [], components, relationships })

  it('takes the built one before the planned one, then the one in more steps, then the shorter name', () => {
    const board = make([
      line('r1', 'a', 'b', 'Short', 'agent-proposal'),
      line('r2', 'b', 'a', 'A longer name'),
      line('r3', 'a', 'b', 'Even longer than that one'),
    ])
    const words = lineWords(board)
    expect(words.get('r2')).toBe('A longer name +2')
    expect([words.get('r1'), words.get('r3')]).toEqual(['', ''])
  })

  it('takes the one more steps light before a shorter name', () => {
    const board = {
      ...make([line('r1', 'a', 'b', 'Short'), line('r2', 'a', 'b', 'A longer name')]),
      scenarios: [{ id: 's', title: 'S', steps: [{ caption: 'One', highlight: ['r2'] }] }],
    }
    expect(lineWords(board).get('r2')).toBe('A longer name +1')
  })

  it('takes the shorter name when nothing else tells them apart', () => {
    const words = lineWords(make([line('r1', 'a', 'b', 'A longer name'), line('r2', 'a', 'b', 'Short')]))
    expect(words.get('r2')).toBe('Short +1')
  })

  it('counts a connection to a planned part as planned', () => {
    const board = make([line('r1', 'a', 'b', 'One'), line('r2', 'a', 'c', 'Two')], [part('a'), part('b'), part('c', 'agent-proposal')])
    expect([...plannedConnections(board)]).toEqual(['r2'])
  })
})
