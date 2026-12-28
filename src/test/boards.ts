import { board, type Board } from '../board/schema'
import { placeCards } from '../layout/cards'
import { freePlace } from '../layout/freePlace'
import type { Point, Rect } from '../layout/geometry'

/** Every board file the tests lay out: the examples, the browser test fixtures, and the routing fixtures. */
export const boardSources = {
  ...import.meta.glob('../../e2e/fixtures/*.board.json', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../examples/*.board.json', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../canvas/fixtures/*.board.json', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>

/**
 * A board without the places its author set, as the app lays it out by itself. The built-in examples are staged by hand, and a
 * rule about where the layout puts a part is checked on this.
 */
export const unstaged = (b: Board): Board => ({
  ...b,
  components: b.components.map(({ position: _p, ...part }) => part),
})

/** The file name of a board source path. */
export const fileName = (path: string) => path.split('/').pop() as string

/** A small seeded generator, so a failing board is the same on every run. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A board of loose parts and groups of one to four parts, joined by random connections, some of them loops. */
export function generatedBoard(seed: number): Board {
  const next = random(seed)
  const pick = (n: number) => Math.floor(next() * n)
  const groupCount = 1 + pick(5)
  const looseCount = pick(5)
  const components = [
    ...Array.from({ length: looseCount }, (_, i) => ({ id: `l${i}`, label: `Loose ${i}`, summary: 'A part.', source: { kind: 'agent-explanation' as const } })),
    ...Array.from({ length: groupCount }, (_, g) =>
      Array.from({ length: 1 + pick(4) }, (_, i) => ({
        id: `g${g}p${i}`,
        label: `Part ${g} ${i}`,
        summary: 'A part.',
        source: { kind: 'agent-explanation' as const },
        group: `g${g}`,
      })),
    ).flat(),
  ]
  const relationships = Array.from({ length: components.length + pick(components.length + 1) }, (_, i) => ({
    id: `r${i}`,
    from: (components[pick(components.length)] as { id: string }).id,
    to: (components[pick(components.length)] as { id: string }).id,
    kind: 'sends-data-to' as const,
    label: `link ${i}`,
    source: { kind: 'agent-explanation' as const },
  })).filter((r) => r.from !== r.to)
  return parsedBoard({
    id: `gen-${seed}`,
    goal: 'Generated.',
    groups: Array.from({ length: groupCount }, (_, g) => ({ id: `g${g}`, label: `Group ${g}` })),
    components,
    relationships,
  })
}

/** The pieces of a board a test writes by hand. A relationship may leave out its `kind`. */
interface BoardParts {
  id?: string
  goal?: string
  groups: { id: string; label: string }[]
  components: object[]
  relationships: object[]
}

/** A board file made from its pieces: the envelope and a `kind` are filled in, and the result is parsed the way a file is. */
export function parsedBoard({ id = 'test-board', goal = 'A board for a test.', groups, components, relationships }: BoardParts): Board {
  return board.parse({
    format: 'anatomy-board',
    schemaVersion: 1,
    revision: 1,
    id,
    title: id,
    goal,
    scope: { includes: ['x'], excludes: [] },
    groups,
    components,
    relationships: relationships.map((r) => ({ kind: 'sends-data-to', ...r })),
  })
}

/** The number of generated boards the layout and routing tests run on. */
export const GENERATED_BOARDS = 150

/** A step from where a part sits, in one of the four directions, at which a drop of it covers nothing and stays where it was let go. */
export function freeStep(b: Board, id: string, distance = 1600): Point {
  const rects = placeCards(b, { positions: {}, sizes: {} })
  const home = rects[id] as Rect
  for (const step of [
    { x: 0, y: -distance },
    { x: -distance, y: 0 },
    { x: distance, y: 0 },
    { x: 0, y: distance },
  ]) {
    const there = { ...rects, [id]: { ...home, x: home.x + step.x, y: home.y + step.y } }
    const free = freePlace(b, there, [id])
    if (free.x === 0 && free.y === 0) return step
  }
  throw new Error('no free step for ' + id)
}
