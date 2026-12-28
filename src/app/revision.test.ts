import { beforeAll, describe, expect, it } from 'vitest'
import { loadBoardCode } from './boardCode'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import { groupAreas, placeCards } from '../layout/cards'
import { overlaps, type Rect } from '../layout/geometry'
import { type Mark } from '../layer/model'
import { serializeLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import { clone } from '../test/testBoards'
import { boardSources, fileName, generatedBoard, GENERATED_BOARDS, unstaged } from '../test/boards'
import { mergeLayers } from '../layer/merge'
import { initialState, reducer, type AppState } from './state'

/** Every valid board the tests know with room to add, remove, and change a part: the examples and the browser fixtures. */
const boards: { name: string; board: Board }[] = Object.entries(boardSources)
  .filter(([path]) => !path.includes('/canvas/fixtures/'))
  .flatMap(([path, text]) => {
    const parsed = parseBoard(text)
    return parsed.ok && parsed.board.components.length >= 4 ? [{ name: fileName(path), board: parsed.board }] : []
  })

const ADDED = 'added-in-revision'

/**
 * The next revision of a board: one part added, connected from a neighbor and in its group; one part removed, with its
 * connections; and one connection that survives with a new label.
 */
function revise(board: Board) {
  const next = clone(board)
  next.revision += 1
  const anchor = next.components.find((c) => next.relationships.some((r) => r.from === c.id || r.to === c.id)) ?? next.components[0]!
  const removed = [...next.components].reverse().find((c) => c.id !== anchor.id)!
  next.components = next.components.filter((c) => c.id !== removed.id)
  next.relationships = next.relationships.filter((r) => r.from !== removed.id && r.to !== removed.id)
  const changed = next.relationships[0]
  if (changed) changed.label = `${changed.label} again`
  const { position: _p, ...base } = anchor
  next.components.push({ ...base, id: ADDED, label: 'Added in revision', summary: 'A part the next revision adds.' })
  const line = next.relationships[0] ?? board.relationships[0]
  next.relationships.push({
    ...(line ?? { kind: 'sends-data-to', source: { kind: 'agent-explanation' } }),
    id: 'added-line',
    from: anchor.id,
    to: ADDED,
    label: 'hands over to',
  } as Board['relationships'][number])
  return { next, anchor: anchor.id, removed: removed.id, changed: changed?.id }
}

const open = (board: Board, state: AppState = initialState): AppState => reducer(state, { type: 'boardOpened', board, warnings: [] })
const rectsOf = (s: AppState): Record<string, Rect> => placeCards(s.board!, s.layer!)

/** The clear room between two rects, edge to edge. 0 when they touch or overlap. */
function gap(a: Rect, b: Rect): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width))
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height))
  return Math.hypot(dx, dy)
}

/** How far a card moved against the others: the largest move left after the move of the first card is taken away. */
function relativeMove(before: Record<string, Rect>, after: Record<string, Rect>): { id: string; by: number } {
  const ids = Object.keys(before).filter((id) => after[id])
  const ref = ids[0]!
  const sx = after[ref]!.x - before[ref]!.x
  const sy = after[ref]!.y - before[ref]!.y
  let worst = { id: '', by: 0 }
  for (const id of ids) {
    const by = Math.hypot(after[id]!.x - before[id]!.x - sx, after[id]!.y - before[id]!.y - sy)
    if (by > worst.by) worst = { id, by }
  }
  return worst
}

function checkRevision(board: Board) {
  const first = open(board)
  const before = rectsOf(first)
  const { next, anchor, removed } = revise(board)
  const second = open(next, first)
  const after = rectsOf(second)
  const added = after[ADDED]!
  return { first, second, before, after, added, anchor, removed, next }
}

// The state works on an open board with the code of the board, which the app loads before a board opens.
beforeAll(async () => {
  await loadBoardCode()
})

describe('a new revision keeps the map still', () => {
  for (const { name, board } of boards) {
    it(`no surviving card moves against the others on ${name}`, () => {
      const { before, after } = checkRevision(board)
      expect(relativeMove(before, after).by).toBeLessThanOrEqual(0.5)
    })

    it(`the new part sits next to its neighbor, clear of every card and of the removed one, on ${name}`, () => {
      const { before, after, added, anchor, removed, next } = checkRevision(board)
      for (const [id, r] of Object.entries(after)) if (id !== ADDED) expect(gap(added, r), `${ADDED} against ${id}`).toBeGreaterThanOrEqual(48)
      // The place the removed part had is left to its ghost.
      expect(gap(added, before[removed]!)).toBeGreaterThanOrEqual(48)
      // Beside it, or one column step further along its row when the spot beside it is taken: a label's column gap, a card, and a gap.
      expect(gap(added, after[anchor]!)).toBeLessThanOrEqual(432)
      const group = next.components.find((c) => c.id === ADDED)!.group
      const areas = groupAreas(next, after)
      const areasBefore = groupAreas(next, Object.fromEntries(Object.entries(after).filter(([id]) => id !== ADDED)))
      for (const [g, area] of Object.entries(areas)) {
        if (g === group) continue
        expect(overlaps(area, added), `${ADDED} inside the area of ${g}`).toBe(false)
      }
      if (group !== undefined) {
        const own = areas[group]!
        // The group grows to take the new part in, and never over a card that is not in it.
        for (const c of next.components) {
          if (c.group === group) continue
          const r = after[c.id]!
          const was = areasBefore[group] !== undefined && overlaps(areasBefore[group]!, r)
          if (!was) expect(overlaps(own, r), `${c.id} under the area of ${group}`).toBe(false)
        }
      }
    })
  }

  // Each board is laid out in full before its revision opens. The boards go in batches of 30, so a busy machine slows a
  // batch and never makes one case carry every layout.
  const BATCH = 30
  for (let first = 0; first < GENERATED_BOARDS; first += BATCH) {
    const last = Math.min(first + BATCH, GENERATED_BOARDS) - 1
    it(`holds on generated boards ${first} to ${last}: nothing moves, and the new part overlaps nothing`, () => {
      for (let seed = first; seed <= last; seed++) {
        const board = generatedBoard(seed)
        if (board.components.length < 3) continue
        const { before, after, added } = checkRevision(board)
        expect(relativeMove(before, after).by, `seed ${seed}`).toBeLessThanOrEqual(0.5)
        for (const [id, r] of Object.entries(after)) if (id !== ADDED) expect(overlaps(added, r), `seed ${seed}: ${id}`).toBe(false)
      }
    })
  }

  it('places the same way twice, and opening the same revision again stores nothing new', () => {
    const { board } = boards[0]!
    const first = open(board)
    const { next } = revise(board)
    const a = open(next, first)
    const b = open(next, first)
    expect(rectsOf(a)).toEqual(rectsOf(b))
    expect(open(board, first).layer).toEqual(first.layer)
  })

  it('keeps a card the user moved where the user put it', () => {
    const { board } = boards[0]!
    const id = board.components[0]!.id
    const first = reducer(open(board), { type: 'cardsMoved', positions: { [id]: { x: -2000, y: -1500 } } })
    const second = open(revise(board).next, first)
    expect(rectsOf(second)[id]).toMatchObject({ x: -2000, y: -1500 })
  })
})

describe('Tidy layout', () => {
  for (const { name, board } of boards.slice(0, 4)) {
    it(`lays ${name} out again as if it opened fresh, as one step of undo`, () => {
      const { second, next } = checkRevision(board)
      const id = next.components[0]!.id
      const moved = reducer(second, { type: 'cardsMoved', positions: { [id]: { x: -3000, y: -3000 } } })
      const tidied = reducer(moved, { type: 'layoutTidied' })
      expect(tidied.layer!.positions).toEqual({})
      expect(rectsOf(tidied)).toEqual(placeCards(next, { positions: {}, sizes: {} }))
      const back = reducer(tidied, { type: 'undo' })
      expect(back.layer).toEqual(moved.layer)
      expect(reducer(back, { type: 'redo' }).layer).toEqual(tidied.layer)
    })
  }

  it('changes nothing, and adds no step of undo, when the board is already tidy', () => {
    const state = open(boards[0]!.board)
    expect(reducer(state, { type: 'layoutTidied' })).toBe(state)
  })
})

const AT = '2026-11-27T00:00:00.000Z'
const circle = (id: string, r: Rect): Mark => ({ id, kind: 'ellipse', createdAt: AT, x: r.x + 24, y: r.y + 16, width: 160, height: 96 })
const stroke = (id: string, r: Rect): Mark => ({
  id,
  kind: 'stroke',
  createdAt: AT,
  points: [
    { x: r.x + 10, y: r.y + r.height / 2 },
    { x: r.x + r.width / 2, y: r.y + r.height - 10 },
    { x: r.x + r.width - 10, y: r.y + r.height / 2 },
  ],
})
const away: Mark = { id: 'mark-faraway01', kind: 'ellipse', createdAt: AT, x: -9000, y: -9000, width: 200, height: 40 }

/** Where a mark sits against a card: the offset of its first point or its corner from the card's corner. */
function offset(mark: Mark, card: Rect) {
  const at = mark.kind === 'stroke' ? mark.points[0]! : mark.kind === 'arrow' ? mark.from : { x: mark.x, y: mark.y }
  return { x: at.x - card.x, y: at.y - card.y }
}

describe('marks stay over the card they covered', () => {
  for (const { name, board } of boards) {
    it(`across a new revision and Tidy layout on ${name}`, () => {
      let state = open(board)
      const rects = rectsOf(state)
      const [a, b] = board.components.filter((c) => c.id !== revise(board).removed)
      state = reducer(state, { type: 'markAdded', mark: circle('mark-circlea1', rects[a!.id]!) })
      // The first mark keeps the places of the cards it was drawn on.
      expect(state.layer!.placed).toBeDefined()
      expect(rectsOf(state)).toEqual(rects)
      state = reducer(state, { type: 'markAdded', mark: stroke('mark-strokeb1', rects[b!.id]!) })
      state = reducer(state, { type: 'markAdded', mark: away })
      const marks = () => Object.fromEntries(state.layer!.marks.map((m) => [m.id, m]))
      const expectAligned = () => {
        const now = rectsOf(state)
        expect(offset(marks()['mark-circlea1']!, now[a!.id]!)).toEqual(offset(circle('x', rects[a!.id]!), rects[a!.id]!))
        expect(offset(marks()['mark-strokeb1']!, now[b!.id]!)).toEqual(offset(stroke('x', rects[b!.id]!), rects[b!.id]!))
      }
      state = open(revise(board).next, state)
      expectAligned()
      state = reducer(state, { type: 'layoutTidied' })
      expectAligned()
      expect(marks()['mark-faraway01']).toEqual(away)
    })
  }
})

/** Cards that sit under the area of a group they are not in, and pairs of group areas that overlap. */
function spills(board: Board, rects: Record<string, Rect>): string[] {
  const areas = groupAreas(board, rects)
  const found: string[] = []
  for (const c of board.components) {
    const r = rects[c.id]
    if (!r) continue
    for (const [g, area] of Object.entries(areas)) if (g !== c.group && overlaps(area, r)) found.push(`${c.id} under ${g}`)
  }
  const ids = Object.keys(areas)
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) if (overlaps(areas[ids[i]!]!, areas[ids[j]!]!)) found.push(`${ids[i]} over ${ids[j]}`)
  return found
}

/** The next revision with `count` new parts in the group of `from`, each joined from it. */
function addTo(board: Board, from: string, count: number): Board {
  const next = clone(board)
  next.revision += 1
  const anchor = next.components.find((c) => c.id === from)!
  const { position: _p, ...base } = anchor
  for (let i = 0; i < count; i++) {
    next.components.push({ ...base, id: `extra-${i}`, label: `Extra part ${i}`, summary: 'A part the next revision adds.' })
    next.relationships.push({
      ...(next.relationships[0] ?? { kind: 'sends-data-to', source: { kind: 'agent-explanation' } }),
      id: `extra-line-${i}`,
      from,
      to: `extra-${i}`,
      label: 'hands over to',
    } as Board['relationships'][number])
  }
  return next
}

describe('a revision never spreads a group over another group', () => {
  for (const { name, board } of boards) {
    it(`adding 1 to 3 parts next to any part of ${name}`, () => {
      const first = open(board)
      expect(spills(board, rectsOf(first))).toEqual([])
      const failures: string[] = []
      for (const c of board.components) {
        for (const count of [1, 2, 3]) {
          const second = open(addTo(board, c.id, count), first)
          const found = spills(second.board!, rectsOf(second))
          if (found.length > 0) failures.push(`${count} beside ${c.id}: ${found.join(', ')}`)
        }
      }
      expect(failures).toEqual([])
    })

    // Without the places the board gives: a place the agent writes wins, so a part that keeps one stays there in any group.
    it(`moving a part to another group of ${name}`, () => {
      const free = unstaged(board)
      const first = open(free)
      const failures: string[] = []
      for (const c of free.components) {
        const other = free.groups.find((g) => g.id !== c.group)
        if (!other || free.groups.length < 2) continue
        const next = clone(free)
        next.revision += 1
        next.components.find((x) => x.id === c.id)!.group = other.id
        const second = open(next, first)
        const rects = rectsOf(second)
        const found = spills(next, rects)
        if (found.length > 0) failures.push(`${c.id} to ${other.id}: ${found.join(', ')}`)
      }
      expect(failures).toEqual([])
    })
  }
})

/**
 * Where the new part goes along the flow today, it never goes above its source. On the other boards the source sits in a
 * full row with a card right beside it and another group below, so the only free spot near it is above, and taking one along
 * the flow would move cards that were there: sixteen-parts, sixty-parts, sixty-parts-walkthrough, worst-text, and
 * how-an-llm-works, whose first row is a little wider since the layout opens the gaps its labels need (D250), so the spot one
 * column step along it is no longer clear of the card there.
 */
describe('along the flow', () => {
  for (const file of [
    'refund-approval.board.json',
    'url-shortener.board.json',
    'forty-parts.board.json',
    'anatomy.board.json',
    'claude-code-harness.board.json',
  ]) {
    it(`never goes above the part it comes from on ${file}`, () => {
      const { after, added, anchor } = checkRevision(boards.find((b) => b.name === file)!.board)
      expect(added.y + added.height, `${ADDED} above ${anchor}`).toBeGreaterThan(after[anchor]!.y)
    })
  }
})

/** Every card the user moved a little, so each has a position of its own, and a circle on every card. */
function workedOn(board: Board): AppState {
  let state = open(board)
  const rects = rectsOf(state)
  state = reducer(state, {
    type: 'cardsMoved',
    positions: Object.fromEntries(board.components.map((c) => [c.id, { x: rects[c.id]!.x + 8, y: rects[c.id]!.y + 8 }])),
  })
  board.components.forEach((c, i) => {
    const r = rects[c.id]!
    state = reducer(state, {
      type: 'markAdded',
      mark: { id: `mark-onacard${String(i).padStart(3, '0')}`, kind: 'ellipse', createdAt: AT, x: r.x + 28, y: r.y + 24, width: 120, height: 64 },
    })
  })
  return state
}

const circlesOff = (state: AppState, board: Board) => {
  const rects = rectsOf(state)
  return state.layer!.marks.flatMap((m, i) => {
    if (m.kind !== 'ellipse') return []
    const r = rects[board.components[i]!.id]
    return r && m.x - r.x === 20 && m.y - r.y === 16 ? [] : [board.components[i]!.id]
  })
}

function overlapping(rects: Record<string, Rect>): string[] {
  const ids = Object.keys(rects)
  const found: string[] = []
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) if (overlaps(rects[ids[i]!]!, rects[ids[j]!]!)) found.push(`${ids[i]} on ${ids[j]}`)
  return found
}

describe('a new part with no room', () => {
  for (const { name, board } of boards) {
    it(`never spreads a group over another, even over cards the user moved and marked, on ${name}`, () => {
      const first = workedOn(board)
      const failures: string[] = []
      for (const c of board.components) {
        for (const count of [1, 2, 3]) {
          const second = open(addTo(board, c.id, count), first)
          const rects = rectsOf(second)
          const found = [...spills(second.board!, rects), ...overlapping(rects), ...circlesOff(second, second.board!).map((id) => `circle off ${id}`)]
          if (found.length > 0) failures.push(`${count} beside ${c.id}: ${found.join(', ')}`)
        }
      }
      expect(failures).toEqual([])
    })
  }

  const llm = boards.find((b) => b.name === 'how-an-llm-works.board.json')!.board
  it('tidies the layout, as one step of undo that puts every card back where it was', () => {
    const first = open(llm)
    const before = rectsOf(first)
    const next = addTo(llm, 'sampling', 1)
    const second = open(next, first)
    expect(second.roomMade).toBe(true)
    expect(rectsOf(second)).toEqual(placeCards(next, { positions: {}, sizes: {} }))
    expect(second.history.past).toHaveLength(1)
    const back = reducer(second, { type: 'undo' })
    expect(relativeMove(before, rectsOf(back)).by).toBe(0)
    for (const id of Object.keys(before)) expect(rectsOf(back)[id], id).toEqual(before[id])
    expect(back.history.past).toHaveLength(0)
  })

  it('makes no room on a revision whose new parts fit', () => {
    expect(checkRevision(llm).second.roomMade).toBeUndefined()
  })
})

describe('the places of removed parts', () => {
  const { board } = boards[0]!
  const settled = () => {
    const { second } = checkRevision(board)
    expect(Object.keys(second.layer!.placed!).some((id) => !second.board!.components.some((c) => c.id === id))).toBe(true)
    return second
  }
  const strays = (s: AppState) => Object.keys(s.layer!.placed ?? {}).filter((id) => !s.board!.components.some((c) => c.id === id))

  it('go once the revision is marked seen', () => {
    expect(strays(reducer(settled(), { type: 'roundApproved' }))).toEqual([])
  })

  it('stay when the board opens again before the revision is marked seen, and go once it is', () => {
    const second = settled()
    const again = reducer(initialState, { type: 'boardOpened', board: second.board!, layer: second.layer!, warnings: [] })
    expect(strays(again)).toEqual(strays(second))
    expect(strays(reducer(again, { type: 'roundApproved' }))).toEqual([])
  })

  it('go when the board opens again after the revision was marked seen', () => {
    const seen = reducer(settled(), { type: 'roundApproved' })
    expect(strays(reducer(initialState, { type: 'boardOpened', board: seen.board!, layer: seen.layer!, warnings: [] }))).toEqual([])
  })

  it('come back with an undo after Approve changes, and go again with a redo', () => {
    const before = settled()
    const approved = reducer(before, { type: 'roundApproved' })
    const undone = reducer(approved, { type: 'undo' })
    expect(strays(undone)).toEqual(strays(before))
    expect(strays(reducer(undone, { type: 'redo' }))).toEqual([])
  })

  it('leave nothing for Tidy layout to do once the board is tidy and reviewed', () => {
    const tidied = reducer(reducer(settled(), { type: 'layoutTidied' }), { type: 'roundApproved' })
    expect(reducer(tidied, { type: 'layoutTidied' })).toBe(tidied)
  })
})

describe('Approve changes', () => {
  const settled = () => checkRevision(boards[0]!.board).second

  it('is one step of undo that brings back the changes and the revision to measure from, and redo approves again', () => {
    const before = settled()
    expect(before.changes).toBeDefined()
    const approved = reducer(before, { type: 'roundApproved' })
    expect(approved.changes).toBeUndefined()
    expect(approved.layer?.reviewed).toBe(before.board)
    const undone = reducer(approved, { type: 'undo' })
    expect(undone.layer).toBe(before.layer)
    expect(undone.layer?.reviewed).toBe(before.layer?.reviewed)
    expect(undone.changes).toEqual(before.changes)
    expect(undone.previousBoard).toBe(before.layer?.reviewed)
    const redone = reducer(undone, { type: 'redo' })
    expect(redone.changes).toBeUndefined()
    expect(redone.layer?.reviewed).toBe(before.board)
    expect(redone.layer?.placed).toEqual(approved.layer?.placed)
  })

  it('twice in a row is one step of undo', () => {
    const before = settled()
    const once = reducer(before, { type: 'roundApproved' })
    const twice = reducer(once, { type: 'roundApproved' })
    expect(twice.history).toBe(once.history)
    expect(twice.layer).toBe(once.layer)
    expect(once.history.past).toHaveLength(before.history.past.length + 1)
  })

  it('clears the changes in another window once its work is merged', () => {
    const before = settled()
    const mine = before.layer!
    const theirs = reducer(before, { type: 'roundApproved' }).layer!
    const merged = reducer(before, { type: 'layerMerged', base: mine, theirs, merge: mergeLayers })
    expect(merged.layer?.reviewed).toEqual(before.board)
    expect(merged.changes).toBeUndefined()
  })
})

describe('places that the reader chose', () => {
  /** What a reload does: the layer comes back from its file, and no board is open. */
  const reload = (s: AppState): AppState => {
    const read = readLayer(JSON.parse(serializeLayer(s.layer!)) as unknown)
    if (!read.ok) throw new Error('the layer did not read back')
    return reducer(initialState, { type: 'boardOpened', board: s.board!, layer: read.layer, warnings: [] })
  }
  const drag = (s: AppState, id: string): AppState => reducer(s, { type: 'cardsMoved', positions: { [id]: { x: 4321, y: 4321 } } })
  const at = (s: AppState, id: string) => rectsOf(s)[id]

  /** The next revision, with one part moved to another group. */
  function regrouped(board: Board) {
    const { next } = revise(board)
    const part = next.components.find((c) => c.id !== ADDED && board.components.some((b) => b.id === c.id))!
    const other = next.groups?.find((g) => g.id !== part.group)
    if (!other) return undefined
    part.group = other.id
    return { next, id: part.id }
  }

  for (const { name, board } of boards) {
    it(`a regrouped card that the reader dragged stays after a reload on ${name}`, () => {
      const r = regrouped(board)
      if (!r) return
      const moved = drag(open(r.next, open(board)), r.id)
      expect(at(reload(moved), r.id)).toEqual(at(moved, r.id))
    })

    it(`a regrouped card that the reader dragged stays when a second revision lands before the first is seen on ${name}`, () => {
      const r = regrouped(board)
      if (!r) return
      const moved = drag(open(r.next, open(board)), r.id)
      const third = clone(r.next)
      third.revision += 1
      third.title = `${third.title} again`
      const after = open(third, moved)
      expect(at(after, r.id)).toEqual(at(moved, r.id))
      expect(after.changes?.added.components).toContain(ADDED)
    })

    it(`a new card stays beside a neighbor that the reader moved, across a reload, on ${name}`, () => {
      const { next, anchor } = revise(board)
      const second = drag(open(next, open(board)), anchor)
      expect(at(reload(second), ADDED)).toEqual(at(second, ADDED))
    })

    it(`a revision written while the app was closed is placed from the board the reader saw on ${name}`, () => {
      const seen = reload(open(board))
      const { next } = revise(board)
      const written = reducer(initialState, { type: 'boardOpened', board: next, layer: seen.layer!, warnings: [] })
      expect(at(written, ADDED)).toEqual(at(open(next, open(board)), ADDED))
      expect(written.changes?.added.components).toEqual([ADDED])
    })
  }

  it('keeps the ghost of a part removed in the first revision when a second revision lands before it is seen', () => {
    const { board } = boards[0]!
    const { next, removed } = revise(board)
    const second = open(next, open(board))
    const third = clone(next)
    third.revision += 1
    third.title = `${third.title} again`
    const after = open(third, second)
    expect(after.layer!.placed![removed]).toEqual(second.layer!.placed![removed])
    expect(after.changes?.removed.components).toEqual([removed])
  })
})
