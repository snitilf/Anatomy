import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import { placeCards } from '../layout/cards'
import type { Rect } from '../layout/geometry'
import { emptyLayer } from '../layer/model'
import { computeGeometry, type Geometry } from './mapGeometry'
import { checkLines } from './crossings'
import { measuringForLayout } from './textMeasure'

/**
 * The solved map of every example and fixture board, as a short fingerprint per line, so a change that makes the solve
 * cheaper cannot move a line or a label by a pixel. The values were captured before the change. They hold on any
 * machine: a unit test measures text with the table of widths, because it has no canvas, and the numbers are rounded
 * to four places before they are hashed.
 */
const DIRECTORIES = ['src/examples', 'e2e/fixtures']

function boardsOnDisk(): [string, Board][] {
  const found: [string, Board][] = []
  for (const directory of DIRECTORIES) {
    for (const file of readdirSync(resolve(process.cwd(), directory))
      .filter((f) => f.endsWith('.board.json'))
      .sort()) {
      const read = parseBoard(readFileSync(resolve(process.cwd(), directory, file), 'utf8'))
      // `many-errors` is a broken board on purpose.
      if (read.ok) found.push([`${directory}/${file}`, read.board])
    }
  }
  return found
}

const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) => {
    if (typeof inner === 'number') return Math.round(inner * 1e4) / 1e4 + 0
    if (inner instanceof Map) return [...inner.entries()]
    return inner
  })

const short = (value: unknown): string => createHash('sha256').update(stable(value)).digest('hex').slice(0, 12)

function fingerprint(geometry: Geometry) {
  return {
    edges: Object.fromEntries([...geometry.edges].map(([id, shape]) => [id, short(shape)])),
    groups: short(geometry.groups),
    ends: short(geometry.ends),
    solved: short(geometry.solved),
    noRoom: short(geometry.noRoom ?? new Map()),
  }
}

describe('the solved map', () => {
  it('is the same on every example and fixture board as it was captured', async () => {
    const boards = boardsOnDisk()
    expect(boards.length).toBeGreaterThanOrEqual(10)
    const captured: Record<string, unknown> = {}
    for (const [name, board] of boards) {
      const layer = emptyLayer(board.id)
      const rects: Record<string, Rect> = placeCards(board, layer)
      const first = computeGeometry(board, rects)
      // The build the map makes after a card moved: lines and labels that kept their place are checked, not solved again.
      const [moved] = board.components
      const after: Record<string, Rect> = { ...rects }
      if (moved) {
        const at = rects[moved.id]
        if (at) after[moved.id] = { ...at, x: at.x + 70, y: at.y + 40 }
      }
      const second = computeGeometry(board, after, first)
      captured[name] = { solved: fingerprint(first), movedOnce: fingerprint(second), checked: short(checkLines(board, rects)) }
    }
    await expect(`${JSON.stringify(captured, null, 2)}\n`).toMatchFileSnapshot('./geometryIdentity.golden.json')
  })
  // The layout keeps its own rulers for text, and the letters that are drawn have another width. Only a label may follow the letters.
  it('draws every line, end and group area in the same place whatever the width of the letters is', () => {
    const lines = ({ edges, groups, ends, solved }: Geometry) => ({
      edges: [...edges].map(([id, shape]) => [id, Object.entries(shape).filter(([key]) => !key.startsWith('label'))]),
      groups,
      ends,
      solved,
    })
    for (const [name, board] of boardsOnDisk()) {
      const rects = placeCards(board, emptyLayer(board.id))
      const drawn = computeGeometry(board, rects)
      const kept = measuringForLayout(() => computeGeometry(board, rects))
      expect(stable(lines(drawn)), name).toBe(stable(lines(kept)))
    }
  })
})
