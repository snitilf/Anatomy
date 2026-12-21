import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { ruledWidth } from '../canvas/textMeasure'
import { allBoards, anatomyBoard, clone, everyBoard, refundBoard } from '../layer/testBoards'
import { autoLayout, layoutStats, resetLayoutStats } from './autoLayout'
import {
  CARD_MAX,
  CARD_MIN,
  CARD_SIZE,
  CARD_TEXT,
  CARD_WIDTH,
  cardText,
  clampSize,
  contentSize,
  layoutSize,
  groupAreas,
  nameLineCount,
  placeCards,
  sentenceLines,
  summaryRoom,
  wrapLines,
} from './cards'
import { overlaps, type Rect } from './geometry'

const none = { positions: {}, sizes: {} }
/** The height of a card with a name and two lines, which was the least a card had. */
const USUAL_HEIGHT = 112

/** The same board with every starting position removed, so the layout places every card. */
function withoutPositions(b: Board): Board {
  return { ...b, components: b.components.map(({ position: _p, ...rest }) => rest) }
}

/** The test board with this many parts. Found by count, so a reordered list cannot swap it for another board. */
function boardWith(parts: number): Board {
  const found = allBoards().filter((b) => b.components.length === parts)
  expect(found, `a board of ${parts} parts`).toHaveLength(1)
  return found[0]!
}

function overlapping(rects: readonly Rect[]): number {
  let count = 0
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (overlaps(rects[i]!, rects[j]!)) count++
  return count
}

function bounds(rects: readonly Rect[]) {
  const minX = Math.min(...rects.map((r) => r.x))
  const minY = Math.min(...rects.map((r) => r.y))
  return { width: Math.max(...rects.map((r) => r.x + r.width)) - minX, height: Math.max(...rects.map((r) => r.y + r.height)) - minY }
}

describe('card sizes', () => {
  it('makes a card as tall as its text, on the 8 px grid and within the limits', () => {
    const short = contentSize({ label: 'Clock', summary: 'Tells the time.' })
    expect(short.width).toBe(CARD_WIDTH)
    expect(short.height).toBe(CARD_MIN.height + 16)
    const long = contentSize({
      label: 'A rather long title that needs two lines here',
      summary: 'word '.repeat(60),
    })
    expect(long.height % 8).toBe(0)
    expect(long.height).toBeLessThanOrEqual(CARD_MAX.height)
  })

  it('makes a card with no sentence that fits as tall as its layout box, which gives its name room at every zoom', () => {
    expect(contentSize({ label: 'Clock', summary: 'x'.repeat(400) })).toEqual(layoutSize({ label: 'Clock', summary: 'x'.repeat(400) }))
    expect(contentSize({ label: 'Clock', summary: '' }).height).toBe(112)
    expect(CARD_MIN.height).toBe(Math.ceil((CARD_TEXT.padY * 2 + CARD_TEXT.nameLine) / 8) * 8)
  })

  it('leaves room for more lines on a taller card, and for none on a card as tall as a name', () => {
    const card = { label: 'Policy check' }
    expect(summaryRoom(card, { width: 240, height: 320 })).toBeGreaterThan(summaryRoom(card, { width: 240, height: 112 }))
    expect(summaryRoom(card, { width: 240, height: CARD_MIN.height })).toBe(0)
  })

  it('clamps a size to the limits and snaps it to the grid', () => {
    expect(clampSize({ width: 100, height: 20 })).toEqual(CARD_MIN)
    expect(clampSize({ width: 900, height: 900 })).toEqual(CARD_MAX)
    expect(clampSize({ width: 301, height: 205 })).toEqual({ width: 304, height: 208 })
  })
})

describe('what a card shows, on every example and fixture board', () => {
  const parts = everyBoard().flatMap(([file, board]) => board.components.map((c) => ({ file, c })))
  const ends = (text: string) => [...[...text.matchAll(/[.!?]+(?=\s|$)/g)].map((m) => m.index + m[0].length), text.trimEnd().length]

  it('reads every board', () => {
    expect(everyBoard().length).toBeGreaterThanOrEqual(10)
  })

  it('shows only whole sentences from the start of the summary, within the line cap, or nothing', () => {
    for (const { file, c } of parts) {
      for (const lines of [0, 1, 2, 3, 5, 12]) {
        for (const width of [CARD_MIN.width, CARD_WIDTH, 320, CARD_MAX.width]) {
          const text = cardText(c.summary, width, lines)
          const where = `${file} ${c.id} at ${width} in ${lines} lines`
          if (text === '') continue
          expect(c.summary.startsWith(text), where).toBe(true)
          expect(sentenceLines(text, width), where).toBeLessThanOrEqual(lines)
          expect(ends(c.summary), where).toContain(text.length)
        }
      }
    }
  })

  it('shows the longest run of sentences that fits, so the next sentence would not', () => {
    for (const { file, c } of parts) {
      const text = cardText(c.summary, CARD_WIDTH, CARD_TEXT.summaryLines)
      const next = ends(c.summary).find((end) => end > text.length)
      if (next !== undefined) expect(sentenceLines(c.summary.slice(0, next), CARD_WIDTH), `${file} ${c.id}`).toBeGreaterThan(CARD_TEXT.summaryLines)
    }
  })

  it('makes a card with a sentence exactly as tall as the text it draws, snapped up to the grid, and a card with none as tall as its layout box', () => {
    for (const { file, c } of parts) {
      const size = contentSize(c)
      const text = cardText(c.summary, CARD_WIDTH, CARD_TEXT.summaryLines)
      const name = wrapLines(c.label, CARD_WIDTH - CARD_TEXT.padX * 2, (ch) => (ruledWidth(ch, 'title') * CARD_TEXT.nameSize) / 12)
      expect(name.join('').replace(/\s/g, ''), `${file} ${c.id}: every letter of the name`).toBe(c.label.replace(/\s/g, ''))
      expect(name.length).toBe(nameLineCount(c.label, CARD_WIDTH))
      const drawn = CARD_TEXT.padY * 2 + name.length * CARD_TEXT.nameLine + (text ? CARD_TEXT.gap + sentenceLines(text, CARD_WIDTH) * CARD_TEXT.summaryLine : 0)
      const wanted = Math.max(CARD_MIN.height, Math.ceil(drawn / 8) * 8)
      if (!text) {
        expect(size, `${file} ${c.id}: no sentence`).toEqual(layoutSize(c))
        continue
      }
      expect(size.height, `${file} ${c.id}`).toBe(Math.min(CARD_MAX.height, wanted))
      // The room under the name holds exactly the lines of the sentence that contentSize counted.
      if (drawn <= CARD_MAX.height) expect(cardText(c.summary, size.width, summaryRoom(c, size)), `${file} ${c.id}`).toBe(text)
    }
  })
})

describe('autoLayout', () => {
  it('places every card with no overlap and the same result twice, on every board', () => {
    for (const board of allBoards().map(withoutPositions)) {
      const sizeOf = () => ({ ...CARD_SIZE })
      const a = autoLayout(board, sizeOf)
      expect(Object.keys(a).sort()).toEqual(board.components.map((c) => c.id).sort())
      expect(autoLayout(clone(board), sizeOf)).toEqual(a)
      const rects = Object.values(a).map((p) => ({ ...p, ...CARD_SIZE }))
      expect(overlapping(rects)).toBe(0)
    }
  })

  it('keeps group areas apart, so no group area covers a card of another group', () => {
    for (const board of allBoards().map(withoutPositions)) {
      const rects = placeCards(board, none)
      const areas = groupAreas(board, rects)
      for (const c of board.components) {
        for (const [id, area] of Object.entries(areas)) if (id !== c.group) expect(overlaps(area, rects[c.id]!), `${c.id} under ${id}`).toBe(false)
      }
      const list = Object.values(areas)
      expect(overlapping(list)).toBe(0)
    }
  })

  it('reads left to right: a connection between groups mostly runs forward', () => {
    for (const board of allBoards().map(withoutPositions)) {
      const rects = placeCards(board, none)
      const forward = board.relationships.filter((r) => rects[r.from]!.x < rects[r.to]!.x).length
      const backward = board.relationships.filter((r) => rects[r.from]!.x > rects[r.to]!.x).length
      expect(forward, board.title).toBeGreaterThanOrEqual(backward)
    }
  })

  it('stays compact on the sixteen and forty part boards', () => {
    for (const board of [boardWith(16), boardWith(40)]) {
      const rects = Object.values(placeCards(withoutPositions(board), none))
      const size = bounds(rects)
      // A long strip is hard to read at any zoom. The pieces are packed toward a screen-like shape.
      expect(size.width / size.height).toBeGreaterThan(0.5)
      expect(size.width / size.height).toBeLessThan(3)
      const area = rects.reduce((sum, r) => sum + r.width * r.height, 0)
      // The share of the bounds that cards fill was 0.12 for cards of the usual 112 px. The gaps between cards do not shrink with them.
      const meanHeight = rects.reduce((sum, r) => sum + r.height, 0) / rects.length
      expect(area / (size.width * size.height)).toBeGreaterThan(0.12 * (meanHeight / USUAL_HEIGHT))
    }
  })

  it('does a bounded amount of layout work on the forty part board', () => {
    const forty = withoutPositions(boardWith(40))
    resetLayoutStats()
    autoLayout(forty, () => ({ ...CARD_SIZE }))
    // Dagre runs once per connected piece and spacing, and the shapes tried for one board share those runs.
    expect(layoutStats.layouts).toBe(1)
    expect(layoutStats.dagreRuns).toBeLessThanOrEqual(forty.groups.length + 3)
    // Six row counts for each shape: a fixed number of shapes, never one that grows with the board.
    expect(layoutStats.wrapShapes).toBeLessThanOrEqual(128)
  })

  it('shares dagre runs between shapes on every test board', () => {
    for (const b of allBoards()) {
      resetLayoutStats()
      autoLayout(withoutPositions(b), () => ({ ...CARD_SIZE }))
      expect(layoutStats.dagreRuns, `${b.components.length} parts`).toBeLessThanOrEqual(b.groups.length + 3)
      expect(layoutStats.wrapShapes, `${b.components.length} parts`).toBeLessThanOrEqual(256)
    }
  })

  it('packs cards that no connection joins instead of one long row or column', () => {
    const b = withoutPositions(clone(refundBoard()))
    b.relationships = []
    b.groups = []
    b.components = b.components.map(({ group: _g, ...c }) => c)
    const size = bounds(Object.values(placeCards(b, none)))
    expect(size.width).toBeLessThan(CARD_WIDTH * 7)
    expect(size.height).toBeLessThan(USUAL_HEIGHT * 7)
  })
})

describe('placeCards', () => {
  it('prefers the user position, then the board position, then the layout', () => {
    const b = clone(anatomyBoard())
    const [a, c] = b.components
    a!.position = { x: 10, y: 20 }
    c!.position = { x: 500, y: 600 }
    const r = placeCards(b, { positions: { [c!.id]: { x: -5, y: -6 } }, sizes: {} })
    expect(r[a!.id]).toMatchObject({ x: 10, y: 20 })
    expect(r[c!.id]).toMatchObject({ x: -5, y: -6 })
  })

  it('sizes each card to its text unless the user resized it', () => {
    const b = refundBoard()
    const [a, c] = b.components
    const r = placeCards(b, { positions: {}, sizes: { [a!.id]: { width: 400, height: 300 } } })
    expect(r[a!.id]).toMatchObject({ width: 400, height: 300 })
    expect(r[c!.id]).toMatchObject(contentSize(c!))
  })

  it('places cards without a position clear of the cards the board placed, on every board', () => {
    for (const b of allBoards()) {
      const partial = clone(b)
      partial.components = partial.components.map((c, i) =>
        i % 2 === 0 ? { ...c, position: { x: (i % 4) * 300, y: Math.floor(i / 4) * 200 } } : (({ position: _p, ...rest }) => rest)(c),
      )
      const r = placeCards(partial, none)
      expect(overlapping(Object.values(r))).toBe(0)
      expect(placeCards(partial, none)).toEqual(r)
    }
  })

  it('keeps the other cards in place when the user moves one to an empty spot', () => {
    for (const b of allBoards().map(withoutPositions)) {
      const first = b.components[0]!
      const before = placeCards(b, none)
      const far = { x: -5000, y: -5000 }
      const r = placeCards(b, { positions: { [first.id]: far }, sizes: {} })
      expect(r[first.id]).toMatchObject(far)
      for (const c of b.components) if (c.id !== first.id) expect(r[c.id]).toEqual(before[c.id])
    }
  })

  it('never leaves a card under one the user moved: the auto-placed card steps aside', () => {
    for (const b of allBoards().map(withoutPositions)) {
      const [first, second] = b.components
      const before = placeCards(b, none)
      const r = placeCards(b, {
        positions: { [first!.id]: { x: before[second!.id]!.x + 20, y: before[second!.id]!.y + 10 } },
        sizes: { [first!.id]: { width: 320, height: 200 } },
      })
      for (const c of b.components) if (c.id !== first!.id) expect(overlaps(r[c.id]!, r[first!.id]!), c.id).toBe(false)
    }
  })

  it('lays out a card a new revision adds without putting it on a card the user moved', () => {
    for (const b of allBoards().map(withoutPositions)) {
      const before = placeCards(b, none)
      const moved = Object.fromEntries(b.components.slice(0, 3).map((c) => [c.id, { x: before[c.id]!.x + 30, y: before[c.id]!.y + 30 }]))
      const next = clone(b)
      next.components.push({ ...next.components[0]!, id: 'added-in-revision-two', label: 'Added later' })
      next.relationships.push({ ...next.relationships[0]!, id: 'added-connection', from: next.components[1]!.id, to: 'added-in-revision-two' })
      const r = placeCards(next, { positions: moved, sizes: {} })
      for (const id of Object.keys(moved)) expect(overlaps(r['added-in-revision-two']!, r[id]!)).toBe(false)
    }
  })
})

describe('wrapLines', () => {
  const samples = [
    '',
    'short',
    'a b c d e f g h i j',
    '   spaced   out\n\nwords  ',
    'x'.repeat(500),
    `${'y'.repeat(37)} tail ${'z'.repeat(81)} end`,
    '\u{1F525}'.repeat(60),
    `emoji \u{1F642}\u{1F525} and ${'\u{1F600}'.repeat(30)} words`,
    'Authentication_and_Authorization_Gateway_Service_Orchestrat',
  ]
  const even = () => 6

  it('fits a text in the lines that its width allows', () => {
    expect(wrapLines('short', 200, even)).toHaveLength(1)
    expect(wrapLines('a b c d e f g h i j', 60, even)).toHaveLength(2)
    expect(wrapLines('x'.repeat(70), 120, even)).toHaveLength(4)
    expect(wrapLines('', 120, even)).toHaveLength(1)
  })

  it('keeps every word in order and loses no character but the spaces', () => {
    for (const text of samples) {
      for (const width of [1, 6, 40, 100, 212, 400]) {
        expect(wrapLines(text, width, even).join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
      }
    }
  })

  it('never makes a line wider than the width, unless one character is', () => {
    for (const text of samples) {
      for (const line of wrapLines(text, 100, even)) expect(Array.from(line).length * 6).toBeLessThanOrEqual(100)
    }
  })

  it('weighs a wide character as more than one, when told to', () => {
    const lines = wrapLines('\u{1F525}'.repeat(10), 60, (c) => (c.codePointAt(0)! >= 0x1f000 ? 12 : 6))
    expect(lines.every((l) => Array.from(l).length <= 5)).toBe(true)
  })

  it('wraps a very long unbroken word in linear time', () => {
    const start = performance.now()
    expect(wrapLines('a'.repeat(200_000), 212, () => 6.3).length).toBeGreaterThan(1000)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})
