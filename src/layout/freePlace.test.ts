import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { boardSources, generatedBoard, parsedBoard } from '../test/boards'
import { allBoards } from '../layer/testBoards'
import { groupAreas, placeCards } from './cards'
import { freePlace } from './freePlace'
import { inflate, overlaps, type Rect } from './geometry'
import { LANE } from './groupArea'
import { GROUP_GAP } from './groups'
import { PUSH_GAP } from './push'

const NONE = { positions: {}, sizes: {} }
const card = (x: number, y: number, width = 240, height = 112): Rect => ({ x, y, width, height })

const sixty = (): Board => {
  const text = Object.entries(boardSources).find(([path]) => path.endsWith('sixty-parts.board.json'))?.[1]
  return JSON.parse(text as string) as Board
}

function part(id: string, group?: string) {
  return { id, label: id, summary: 's', source: { kind: 'agent-explanation' as const }, ...(group === undefined ? {} : { group }) }
}

function boardOf(groups: Record<string, string[]>, loose: string[] = []): Board {
  return parsedBoard({
    groups: Object.keys(groups).map((id) => ({ id, label: id })),
    components: [...Object.entries(groups).flatMap(([g, ids]) => ids.map((id) => part(id, g))), ...loose.map((id) => part(id))],
    relationships: [],
  })
}

const moved = (rects: Record<string, Rect>, ids: readonly string[], dx: number, dy: number): Record<string, Rect> => {
  const out = { ...rects }
  for (const id of ids) out[id] = { ...(rects[id] as Rect), x: rects[id]!.x + dx, y: rects[id]!.y + dy }
  return out
}

/** Whether the cards in hand cover nothing, written out apart from `freePlace`. */
function coversNothing(board: Board, rects: Record<string, Rect>, ids: readonly string[]): string[] {
  const hand = new Set(ids)
  const areas = groupAreas(board, rects)
  const group = board.components.find((c) => c.id === ids[0])?.group
  const members = board.components.filter((c) => c.group === group)
  const out: string[] = []
  const loose = board.components.filter((c) => c.group === undefined && !hand.has(c.id))
  if (group === undefined) {
    const own = rects[ids[0]!] as Rect
    for (const c of loose) if (overlaps(own, inflate(rects[c.id]!, PUSH_GAP))) out.push(`${ids[0]} covers ${c.id}`)
    for (const [g, a] of Object.entries(areas)) if (overlaps(own, inflate(a, GROUP_GAP))) out.push(`${ids[0]} covers area ${g}`)
    return out
  }
  const own = areas[group] as Rect
  for (const [g, a] of Object.entries(areas)) if (g !== group && overlaps(own, inflate(a, GROUP_GAP))) out.push(`area ${group} covers area ${g}`)
  for (const c of loose) if (overlaps(own, inflate(rects[c.id]!, GROUP_GAP))) out.push(`area ${group} covers ${c.id}`)
  if (!members.every((m) => hand.has(m.id)))
    for (const id of ids)
      for (const m of members) if (!hand.has(m.id) && overlaps(rects[id]!, inflate(rects[m.id]!, PUSH_GAP))) out.push(`${id} covers ${m.id}`)
  return out
}

/** A small seeded generator, so a failing drop is the same on every run. */
function seeded(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('freePlace', () => {
  it('leaves a card where it is when it covers nothing, on every example board', () => {
    for (const b of [...allBoards(), sixty()]) {
      const rects = placeCards(b, NONE)
      for (const c of b.components) expect(freePlace(b, rects, [c.id]), `${b.id} ${c.id}`).toEqual({ x: 0, y: 0 })
      for (const g of b.groups) {
        const ids = b.components.filter((c) => c.group === g.id).map((c) => c.id)
        if (ids.length > 0) expect(freePlace(b, rects, ids), `${b.id} ${g.id}`).toEqual({ x: 0, y: 0 })
      }
    }
  })

  it('moves a part dropped on a sibling to the nearest place beside it, and nothing else', () => {
    const b = boardOf({ g: ['a', 'b', 'c'] })
    const rects = { a: card(0, 0), b: card(0, 200), c: card(300, 0) }
    const dropped = moved(rects, ['a'], 20, 190)
    const step = freePlace(b, dropped, ['a'])
    expect(step).not.toEqual({ x: 0, y: 0 })
    expect(coversNothing(b, moved(dropped, ['a'], step.x, step.y), ['a'])).toEqual([])
    // The nearest way out is the short way: no further than the edge of the sibling and the gap.
    expect(Math.hypot(step.x, step.y)).toBeLessThan(PUSH_GAP + 112 + 40)
  })

  it('moves a part dropped on another group out of its area', () => {
    const b = boardOf({ g: ['a', 'x'], h: ['b', 'c'] })
    const rects = { a: card(0, 0), x: card(0, 160), b: card(600, 0), c: card(600, 160) }
    const dropped = moved(rects, ['a'], 600, 60)
    const step = freePlace(b, dropped, ['a'])
    expect(coversNothing(b, moved(dropped, ['a'], step.x, step.y), ['a'])).toEqual([])
  })

  it('moves a group dropped on another group, by whole lanes, with every card by the same step', () => {
    const b = boardOf({ g: ['a', 'x'], h: ['b', 'c'] })
    const rects = { a: card(0, 0), x: card(0, 160), b: card(600, 0), c: card(600, 160) }
    const dropped = moved(rects, ['a', 'x'], 560, 40)
    const step = freePlace(b, dropped, ['a', 'x'])
    expect(Math.abs(step.x % LANE)).toBe(0)
    expect(Math.abs(step.y % LANE)).toBe(0)
    expect(step).not.toEqual({ x: 0, y: 0 })
    expect(coversNothing(b, moved(dropped, ['a', 'x'], step.x, step.y), ['a', 'x'])).toEqual([])
  })

  it('moves a card outside any group that was dropped into a group', () => {
    const b = boardOf({ g: ['a', 'x'] }, ['loose'])
    const rects = { a: card(0, 0), x: card(0, 160), loose: card(600, 600) }
    const dropped = moved(rects, ['loose'], -580, -480)
    const step = freePlace(b, dropped, ['loose'])
    expect(step).not.toEqual({ x: 0, y: 0 })
    expect(coversNothing(b, moved(dropped, ['loose'], step.x, step.y), ['loose'])).toEqual([])
  })

  it('moves a part dropped on a card outside a group', () => {
    const b = boardOf({ g: ['a', 'x'] }, ['loose'])
    const rects = { a: card(0, 0), x: card(0, 160), loose: card(700, 0) }
    const dropped = moved(rects, ['a'], 690, 10)
    const step = freePlace(b, dropped, ['a'])
    expect(coversNothing(b, moved(dropped, ['a'], step.x, step.y), ['a'])).toEqual([])
  })

  it('finds a place on a crowded board of sixty parts', () => {
    const b = sixty()
    const rects = placeCards(b, NONE)
    const target = Object.values(groupAreas(b, rects))[1] as Rect
    const mover = b.components.find((c) => c.group === b.groups[0]!.id)!
    const dropped = moved(rects, [mover.id], target.x + target.width / 2 - rects[mover.id]!.x, target.y + target.height / 2 - rects[mover.id]!.y)
    const step = freePlace(b, dropped, [mover.id])
    expect(coversNothing(b, moved(dropped, [mover.id], step.x, step.y), [mover.id])).toEqual([])
  })

  it('prefers a free place on screen to a nearer one off screen', () => {
    const b = boardOf({ g: ['a', 'b'] })
    const rects = { a: card(0, 0), b: card(300, 0) }
    const dropped = moved(rects, ['a'], 280, 0)
    const nearest = freePlace(b, dropped, ['a'])
    const at = moved(dropped, ['a'], nearest.x, nearest.y)['a'] as Rect
    // A view that holds the dropped card's own place, and the side of the sibling the nearest place is not on.
    const view = nearest.x < 0 ? card(at.x + at.width + 40, -200, 700, 600) : card(at.x - 700, -200, 740, 600)
    const step = freePlace(b, dropped, ['a'], view)
    const there = moved(dropped, ['a'], step.x, step.y)['a'] as Rect
    expect(there.x).toBeGreaterThanOrEqual(view.x)
    expect(there.x + there.width).toBeLessThanOrEqual(view.x + view.width)
    expect(coversNothing(b, moved(dropped, ['a'], step.x, step.y), ['a'])).toEqual([])
  })

  it('never leaves the cards in hand covering anything, over many drops on many boards', () => {
    const boards = [...allBoards(), sixty(), ...Array.from({ length: 12 }, (_, i) => generatedBoard(i + 1))]
    const roll = seeded(7)
    let drops = 0
    for (const b of boards) {
      const rects = placeCards(b, NONE)
      const all = Object.values(rects)
      const span = {
        x: Math.min(...all.map((r) => r.x)),
        y: Math.min(...all.map((r) => r.y)),
        right: Math.max(...all.map((r) => r.x + r.width)),
        bottom: Math.max(...all.map((r) => r.y + r.height)),
      }
      for (let i = 0; i < 24; i++) {
        const asGroup = roll() < 0.4 && b.groups.length > 0
        const g = b.groups[Math.floor(roll() * b.groups.length)]
        const ids = asGroup && g ? b.components.filter((c) => c.group === g.id).map((c) => c.id) : [b.components[Math.floor(roll() * b.components.length)]!.id]
        if (ids.length === 0) continue
        const first = rects[ids[0]!] as Rect
        const to = { x: span.x + roll() * (span.right - span.x), y: span.y + roll() * (span.bottom - span.y) }
        // A group lands on whole lanes, as the drop works it out.
        const q = (d: number) => (ids.length > 1 || asGroup ? Math.round(d / LANE) * LANE : Math.round(d))
        const dropped = moved(rects, ids, q(to.x - first.x), q(to.y - first.y))
        const onScreen = roll() < 0.5 ? card(span.x, span.y, 1400, 900) : undefined
        const step = freePlace(b, dropped, ids, onScreen)
        const final = moved(dropped, ids, step.x, step.y)
        expect(coversNothing(b, final, ids), `${b.id}: ${ids.join(',')} dropped at ${Math.round(to.x)},${Math.round(to.y)}`).toEqual([])
        drops++
      }
    }
    expect(drops).toBeGreaterThan(300)
  })
})
