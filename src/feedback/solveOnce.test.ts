import { afterEach, describe, expect, it, vi } from 'vitest'
import * as graph from '../canvas/mapGeometry'
import fortyText from '../../e2e/fixtures/forty-parts.board.json?raw'
import sixtyText from '../../e2e/fixtures/sixty-parts.board.json?raw'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import { placeCards } from '../layout/cards'
import { resetRouteStats, routeStats } from '../canvas/routing'
import { addLink, addMark, addNote, addProposal, editNote, moveCards } from '../layer/edits'
import { emptyLayer, type Layer, type Mark } from '../layer/model'
import { allBoards } from '../layer/testBoards'
import { buildFeedback, describeMarkFor, mapSceneOf, previewFeedback, solveMap } from './build'
import { markedLayer } from './testLayers'

const load = (text: string): Board => {
  const r = parseBoard(text)
  if (!r.ok) throw new Error('fixture is invalid')
  return r.board
}
const boards = (): Board[] => [...allBoards(), load(fortyText), load(sixtyText)]
const at = new Date('2026-05-01T10:00:00.000Z')
const iso = at.toISOString()
const options = { id: 'feedback-solve', now: at }

// Counts the times the whole map is solved. A search count cannot say, because the router keeps its last work.
vi.mock('../canvas/mapGeometry', async (importOriginal) => {
  const original = await importOriginal<typeof graph>()
  return { ...original, computeGeometry: vi.fn(original.computeGeometry) }
})
const solves = () => vi.mocked(graph.computeGeometry).mock.calls.length
const countSolves = (work: () => void): number => {
  const before = solves()
  work()
  return solves() - before
}

/** A note on a part, and one on every connection. */
function notesOnly(board: Board): Layer {
  const first = board.components[0]
  if (!first) throw new Error('empty board')
  let layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'Part.', target: { type: 'component', id: first.id } }, at, 'note-part01')
  board.relationships.forEach((r, i) => {
    layer = addNote(layer, board, { kind: 'question', text: 'Line.', target: { type: 'relationship', id: r.id } }, at, `note-line${String(i).padStart(2, '0')}`)
  })
  return layer
}

/** The notes, and the marks that read cards and connection IDs but no drawn line. */
function withoutOutlines(board: Board): Layer {
  const first = board.components[0]
  if (!first) throw new Error('empty board')
  let layer = notesOnly(board)
  const marks: Mark[] = [
    { id: 'mark-stky01', createdAt: iso, kind: 'sticky', x: 0, y: 0, width: 400, height: 400, text: 'Here' },
    { id: 'mark-text01', createdAt: iso, kind: 'text', x: 0, y: 0, width: 80, height: 24, text: 'Here' },
    {
      id: 'mark-arrw01',
      createdAt: iso,
      kind: 'arrow',
      from: { type: 'part', id: first.id },
      to: { type: 'relationship', id: board.relationships[0]?.id ?? 'none', t: 0.3 },
    },
  ]
  for (const m of marks) layer = addMark(layer, m)
  return layer
}

describe('the map is solved when a mark asks for a line, and once', () => {
  it('does not solve, and does no search, for a layer with no marks, or with notes on a part and on every connection', () => {
    boards().forEach((board, index) => {
      for (const layer of [emptyLayer(board.id), notesOnly(board)]) {
        resetRouteStats()
        const solved = countSolves(() => {
          previewFeedback(board, layer)
          buildFeedback(board, layer, options)
        })
        expect([index, solved, routeStats.searches]).toEqual([index, 0, 0])
      }
    })
  })

  it('does not solve for marks that read only the cards, once the cards are placed', () => {
    boards().forEach((board, index) => {
      const layer = withoutOutlines(board)
      // The open map has placed its cards already, and placing them is kept for the same board.
      placeCards(board, layer)
      resetRouteStats()
      const solved = countSolves(() => {
        previewFeedback(board, layer)
        buildFeedback(board, layer, options)
      })
      expect([index, solved, routeStats.searches]).toEqual([index, 0, 0])
    })
  })

  it('says the same with the map solved or not, on every board: every connection a note names is one the map draws', () => {
    for (const board of boards()) {
      for (const layer of [notesOnly(board), withoutOutlines(board), markedLayer(board)]) {
        const lazy = buildFeedback(board, layer, options)
        expect(buildFeedback(board, layer, { ...options, scene: solveMap(board, layer).scene })).toEqual(lazy)
      }
      const drawn = mapSceneOf(board, emptyLayer(board.id)).lines
      for (const r of board.relationships) expect(drawn.get(r.id)?.length).toBeGreaterThan(0)
    }
  })

  it('does not solve for a new part with a link', () => {
    const board = load(fortyText)
    const [a] = board.components
    if (!a) throw new Error('board too small')
    const proposal = { id: 'part-aaaaaa', label: 'New', summary: '', x: 0, y: 0, width: 200, height: 100, createdAt: iso }
    const linked = addLink(addProposal(emptyLayer(board.id), proposal), board, { from: a.id, to: 'part-aaaaaa', label: 'calls' }, at, 'link-aaaaaa')
    if (!linked.ok) throw new Error('link')
    resetRouteStats()
    expect(countSolves(() => previewFeedback(board, linked.layer))).toBe(0)
    expect(routeStats.searches).toBe(0)
  })

  it('solves once for several callers that pass no scene, and again after an edit or a new revision', () => {
    for (const board of [load(fortyText), boards()[3] ?? load(fortyText)]) {
      const layer = markedLayer(board)
      const [first] = layer.marks
      if (!first) throw new Error('no mark')
      expect(
        countSolves(() => {
          previewFeedback(board, layer)
          previewFeedback(board, layer)
          buildFeedback(board, layer, options)
          describeMarkFor(board, layer, first)
        }),
      ).toBe(1)

      // An edit makes a new layer, which is a new solve.
      const edited = addMark(layer, { id: 'mark-more01', createdAt: iso, kind: 'ellipse', x: 0, y: 0, width: 50, height: 50 })
      expect(edited).not.toBe(layer)
      expect(countSolves(() => previewFeedback(board, edited))).toBe(1)
      // A revision makes a new board, which is a new solve.
      expect(countSolves(() => previewFeedback(structuredClone(board), layer))).toBe(1)
    }
  })

  it('shows the answer of the layer it is given, never one held for an earlier layer', () => {
    const board = load(fortyText)
    const layer = markedLayer(board)
    const before = previewFeedback(board, layer)
    const moved = moveCards(layer, Object.fromEntries(board.components.slice(0, 6).map((c, i) => [c.id, { x: 3000 + i * 400, y: 3000 }])))
    const after = previewFeedback(board, moved)
    expect(after).not.toEqual(before)
    expect(previewFeedback(board, layer)).toEqual(before)
    expect(previewFeedback(board, moved)).toEqual(after)
    expect(mapSceneOf(board, moved)).toEqual(solveMap(board, moved).scene)
  })
})

describe('what the held map is built from', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is frozen data: no step of a build writes to the board or to the layer', () => {
    const deepFreeze = <T>(value: T): T => {
      if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        Object.freeze(value)
        for (const inner of Object.values(value)) deepFreeze(inner)
      }
      return value
    }
    const board = deepFreeze(load(fortyText))
    const layer = deepFreeze(markedLayer(board))
    expect(() => previewFeedback(board, layer)).not.toThrow()
    expect(() => mapSceneOf(board, layer)).not.toThrow()
  })

  it('is made by every layer edit as a new object, so the board and layer keys catch each change', () => {
    const board = load(fortyText)
    const layer = markedLayer(board)
    const note = layer.notes[0]
    const mark = layer.marks[0]
    const [a] = board.components
    if (!note || !mark || !a) throw new Error('missing items')
    const edits: Layer[] = [
      editNote(layer, note.id, 'Changed wording.', at),
      moveCards(layer, { [a.id]: { x: 1, y: 1 } }),
      addMark(layer, { id: 'mark-more01', createdAt: iso, kind: 'rect', x: 0, y: 0, width: 5, height: 5 }),
    ]
    for (const next of edits) expect(next).not.toBe(layer)
    // The layer the edits started from is as it was.
    expect(layer).toEqual(markedLayer(board))
  })

  it('does not depend on the width of the text, so a font that loads later cannot make it stale', async () => {
    const sixty = load(sixtyText)
    const layer = markedLayer(sixty)
    const widths: number[] = []
    const scenes: { rects: unknown; lines: [string, unknown][] }[] = []
    for (const scale of [undefined, 0.4, 3]) {
      vi.resetModules()
      vi.unstubAllGlobals()
      if (scale !== undefined) {
        vi.stubGlobal(
          'OffscreenCanvas',
          class {
            getContext() {
              return { font: '', measureText: (t: string) => ({ width: t.length * 11 * scale }) }
            }
          },
        )
        vi.stubGlobal('document', { fonts: { check: () => true, load: () => Promise.resolve() } })
      }
      const measure = await import('../canvas/textMeasure')
      const build = await import('./build')
      widths.push(measure.textWidth('Hello', 'label'))
      const { scene } = build.solveMap(sixty, layer)
      scenes.push({ rects: scene.rects, lines: [...scene.lines] })
    }
    // The stand-in really changed the widths each time, and the map did not change.
    expect(new Set(widths).size).toBe(3)
    expect(scenes[1]).toEqual(scenes[0])
    expect(scenes[2]).toEqual(scenes[0])
  })
})
