import type { Point } from '../layout/geometry'

/**
 * Lines as a hand draws them with a mouse, made from a fixed seed. Nobody drew them: each is an ideal shape, or a letter as strokes,
 * with what a hand adds to it. That is a slow drift off the line, a fast tremor, corners that are cut or overshot, sides that lean,
 * ends that miss each other, and points that are far apart where the hand is fast.
 */
export interface DrawnLine {
  /** What it is, such as `arrow in two, 135°, 260 px`. */
  name: string
  kind: 'arrow' | 'box' | 'circle' | 'line' | 'letter' | 'number' | 'cross' | 'scribble'
  strokes: Point[][]
}

type Random = () => number

/** Numbers from 0 to 1 that are the same for the same seed. */
export function randomFrom(seed: number): Random {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

const between = (r: Random, low: number, high: number) => low + (high - low) * r()
const near = (r: Random, by: number) => between(r, -by, by)

/**
 * A path through `corners` as a hand follows it. `shake` is 1 for a usual hand. How far a hand drifts goes with the length of the
 * piece that it draws, and it slows down at a corner, so the mouse says more places there.
 */
export function byHand(corners: readonly Point[], r: Random, shake: number): Point[] {
  const path: (Point & { drift: number; pace: number })[] = []
  for (const [i, b] of corners.entries()) {
    const a = corners[i - 1]
    if (!a) {
      path.push({ ...b, drift: 0, pace: 1 })
      continue
    }
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const steps = Math.max(1, Math.round(length / 2))
    for (let s = 1; s <= steps; s++) {
      // A curve is many short pieces, and the hand draws it in one.
      const toCorner = corners.length > 20 ? 20 : Math.min(s, steps - s)
      const drift = (corners.length > 20 ? 150 : Math.min(300, length)) * Math.min(1, 0.3 + toCorner / 20)
      path.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps, drift, pace: Math.min(6, 1 + toCorner / 4) })
    }
  }
  // Two slow waves for the drift, and a fast one for the tremor.
  const waves = [
    { share: 0.02 * shake, size: 0, length: between(r, 120, 260) },
    { share: 0.01 * shake, size: 0, length: between(r, 45, 90) },
    { share: 0, size: 0.8 * shake, length: between(r, 9, 18) },
  ].flatMap((w) => [
    { ...w, turn: r() * 7, along: 'x' as const },
    { ...w, turn: r() * 7, along: 'y' as const },
  ])
  const shaken = path.map((p, i) => {
    const q = { x: p.x, y: p.y }
    for (const w of waves) q[w.along] += Math.sin((i * 2 * Math.PI * 2) / w.length + w.turn) * (w.size + w.share * p.drift)
    return q
  })
  // The hand cuts a corner a little.
  const cut = Math.round(between(r, 0, 2))
  const rounded = shaken.map((_, i) => {
    const around = shaken.slice(Math.max(0, i - cut), i + cut + 1)
    return { x: around.reduce((sum, p) => sum + p.x, 0) / around.length, y: around.reduce((sum, p) => sum + p.y, 0) / around.length }
  })
  // The mouse says where it is from time to time, on whole pixels.
  const out: Point[] = []
  for (let i = 0; i < rounded.length; i += Math.max(1, Math.round(between(r, 0.5, 1) * (path[i]?.pace ?? 1)))) out.push(rounded[i] as Point)
  out.push(rounded.at(-1) as Point)
  return out.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
}

const turned = (p: Point, by: number): Point => ({ x: p.x * Math.cos(by) - p.y * Math.sin(by), y: p.x * Math.sin(by) + p.y * Math.cos(by) })

/** An arrow of a length, at an angle in degrees. In one stroke the head comes by way of the tip or straight across. */
export function arrowCorners(length: number, degrees: number, strokes: 1 | 2, r: Random): Point[][] {
  const barb = Math.max(12, Math.min(length * between(r, 0.18, 0.34), between(r, 24, 44)))
  const spread = () => (between(r, 24, 50) * Math.PI) / 180
  const lean = near(r, 0.1)
  const tip = { x: length, y: 0 }
  const side = (sign: 1 | -1) => {
    const [angle, size] = [spread(), barb * between(r, 0.8, 1.2)]
    return { x: tip.x - Math.cos(angle + sign * lean) * size, y: sign * Math.sin(angle + sign * lean) * size }
  }
  const miss = (p: Point, by: number) => ({ x: p.x + near(r, by), y: p.y + near(r, by) })
  const [left, right] = r() < 0.5 ? [side(1), side(-1)] : [side(-1), side(1)]
  const start = { x: 0, y: 0 }
  const lines =
    strokes === 2
      ? [
          [start, tip],
          [left, miss(tip, 4), right],
        ]
      : r() < 0.7
        ? [[start, tip, left, miss(tip, 3), right]]
        : [[start, tip, left, right]]
  return lines.map((line) => line.map((p) => turned(p, (degrees * Math.PI) / 180)))
}

/** A box, from any corner and in either direction. The last side misses the start, or runs past it. */
export function boxCorners(width: number, height: number, r: Random): Point[] {
  const lean = () => near(r, 0.03)
  let corners = [
    { x: lean() * width, y: lean() * height },
    { x: width * (1 + lean()), y: lean() * height },
    { x: width * (1 + lean()), y: height * (1 + lean()) },
    { x: lean() * width, y: height * (1 + lean()) },
  ]
  const first = Math.floor(r() * 4)
  corners = [...corners.slice(first), ...corners.slice(0, first)]
  if (r() < 0.5) corners = [corners[0] as Point, ...corners.slice(1).reverse()]
  const [start, last] = [corners[0] as Point, corners[3] as Point]
  const share = between(r, 0.94, 1.05)
  return [...corners, { x: last.x + (start.x - last.x) * share, y: last.y + (start.y - last.y) * share }]
}

/** A circle or an oval that is not quite even, from any place and in either direction. It misses its start, or runs past it. */
export function circleCorners(width: number, height: number, r: Random): Point[] {
  const [from, way, round] = [r() * Math.PI * 2, r() < 0.5 ? 1 : -1, between(r, 0.96, 1.05) * Math.PI * 2]
  const [bump, at, drift] = [between(r, 0, 0.035), r() * 7, near(r, 0.03)]
  return Array.from({ length: 61 }, (_, i) => {
    const t = from + (way * round * i) / 60
    const out = 1 + Math.sin(2 * t + at) * bump + (drift * i) / 60
    return { x: (Math.cos(t) * width * out) / 2, y: (Math.sin(t) * height * out) / 2 }
  })
}

/** Letters and numbers in a box of 10 by 10, as a person writes them: strokes split by a space, and `~` before one that is a curve. */
const GLYPHS: Record<string, string> = {
  A: '0,10,5,0,10,10 2,6,8,6',
  B: '1,0,1,10 ~1,0,7,1,7,4,1,5,8,6,8,9,1,10',
  C: '~9,2,6,0,2,1,0,5,2,9,6,10,9,8',
  D: '1,0,1,10 ~1,0,7,1,9,5,7,9,1,10',
  E: '8,0,1,0,1,10,8,10 1,5,6,5',
  F: '8,0,1,0,1,10 1,5,6,5',
  G: '~9,2,5,0,1,2,0,6,3,10,8,9,9,6,5,6',
  H: '1,0,1,10 9,0,9,10 1,5,9,5',
  I: '5,0,5,10',
  J: '~7,0,7,7,5,10,2,9,1,7',
  K: '1,0,1,10 8,0,1,5,8,10',
  L: '1,0,1,10,8,10',
  M: '0,10,1,0,5,7,9,0,10,10',
  N: '1,10,1,0,9,10,9,0',
  P: '1,10,1,0 ~1,0,7,0,8,3,6,5,1,5',
  Q: '~5,0,1,2,0,6,3,10,7,10,10,6,9,2,5,0 6,7,10,11',
  R: '1,10,1,0 ~1,0,7,0,8,3,6,5,1,5 3,5,8,10',
  S: '~8,1,5,0,2,1,2,4,7,6,8,9,5,10,1,9',
  T: '5,0,5,10 0,0,10,0',
  U: '~1,0,1,7,3,10,7,10,9,7,9,0',
  V: '0,0,5,10,10,0',
  W: '0,0,2,10,5,3,8,10,10,0',
  X: '0,0,10,10 10,0,0,10',
  Y: '0,0,5,5,10,0 5,5,5,10',
  'Y stem first': '5,10,5,5 0,0,5,5,10,0',
  Z: '1,0,9,0,1,10,9,10',
  a: '~8,3,4,2,1,5,2,9,6,9,8,4,8,8,10,10',
  b: '~1,0,1,10,1,6,5,4,8,7,5,10,1,9',
  d: '~8,4,4,3,1,6,3,10,7,9,8,5,8,0,8,10',
  e: '~1,6,8,6,7,3,3,3,1,7,4,10,8,9',
  f: '~8,1,5,0,4,3,4,10 1,4,7,4',
  g: '~8,3,4,2,1,5,3,8,7,7,8,3,8,11,5,14,1,12',
  h: '~1,0,1,10,1,6,4,4,7,5,7,10',
  k: '1,0,1,10 6,3,1,7,6,10',
  m: '~1,4,1,10,1,6,3,4,5,6,5,10,5,6,7,4,9,6,9,10',
  n: '~1,4,1,10,1,6,4,4,7,5,7,10',
  o: '~5,3,2,4,1,7,3,10,7,10,9,7,8,4,5,3',
  r: '~1,4,1,10,1,6,3,4,6,4',
  s: '~7,4,4,3,2,5,6,7,6,9,2,10',
  t: '4,0,4,10 1,3,7,3',
  't in one': '4,0,4,10,4,3,1,3,7,3',
  u: '~1,4,1,8,4,10,7,8,7,4,7,10',
  w: '0,4,2,10,4,5,6,10,8,4',
  y: '1,4,4,9 8,4,2,14',
  z: '1,4,7,4,1,10,7,10',
}
const NUMBERS: Record<string, string> = {
  0: '~5,0,2,1,1,5,2,9,5,10,8,9,9,5,8,1,5,0',
  1: '2,3,5,0,5,10',
  '1 with a foot': '2,3,5,0,5,10 2,10,8,10',
  2: '~1,2,4,0,8,2,7,5,1,10,8,10',
  3: '~1,1,5,0,8,2,4,5,8,7,6,10,1,9',
  4: '6,0,0,7,9,7 6,3,6,10',
  '4 in one': '6,10,6,0,0,7,9,7',
  5: '8,0,2,0,2,4,7,4,8,7,6,10,1,9',
  6: '~7,0,2,4,1,8,4,10,8,8,6,5,2,6',
  7: '1,0,9,0,3,10',
  '7 with a bar': '1,0,9,0,3,10 2,5,8,5',
  8: '~7,2,4,0,2,2,5,5,8,8,5,10,1,8,5,5,8,2,6,0',
  9: '~8,3,5,0,1,2,3,5,7,4,8,2,7,10',
}

/** A curve through points, by the rule of Catmull and Rom. */
function curved(points: readonly Point[]): Point[] {
  const at = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))] as Point
  return points.slice(1).flatMap((_, i) =>
    Array.from({ length: 9 }, (__, s) => {
      const t = s / 8
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
      const of = (k: 'x' | 'y') =>
        0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t)
      return { x: of('x'), y: of('y') }
    }),
  )
}

function glyphCorners(text: string, height: number, r: Random): Point[][] {
  const [wide, slant] = [between(r, 0.6, 0.95), near(r, 0.15)]
  return text.split(' ').map((stroke) => {
    const numbers = stroke.replace('~', '').split(',').map(Number)
    const points = Array.from({ length: numbers.length / 2 }, (_, i) => {
      const [x, y] = [((numbers[i * 2] as number) * height) / 10, ((numbers[i * 2 + 1] as number) * height) / 10]
      return { x: x * wide - y * slant + near(r, height * 0.025), y: y + near(r, height * 0.025) }
    })
    return stroke.startsWith('~') ? curved(points) : points
  })
}

/** One half of the proof set, about 300 lines. Another seed gives other lines of the same kinds. */
export function drawnLines(seed: number): DrawnLine[] {
  const r = randomFrom(seed)
  const out: DrawnLine[] = []
  const add = (kind: DrawnLine['kind'], name: string, corners: readonly (readonly Point[])[]) =>
    out.push({ kind, name, strokes: corners.map((line) => byHand(line, r, between(r, 0.5, 1.5))) })
  for (const strokes of [1, 2] as const)
    for (let degrees = 0; degrees < 360; degrees += 45)
      for (const length of [70, 150, 320])
        add('arrow', `arrow in ${strokes === 1 ? 'one' : 'two'}, ${degrees}°, ${length} px`, arrowCorners(length, degrees + near(r, 12), strokes, r))
  for (const size of [84, 160, 320])
    for (const shape of [1, 1, 1, 1.6, 0.6, 2.4]) {
      const [width, height] = [size * Math.max(1, shape), size * Math.max(1, 1 / shape)]
      add('box', `box, ${Math.round(width)} by ${Math.round(height)}`, [boxCorners(width, height, r)])
      add('circle', `circle, ${Math.round(width)} by ${Math.round(height)}`, [circleCorners(width, height, r)])
    }
  for (let i = 0; i < 24; i++) {
    const [a, b] = [between(r, 0, 360), between(r, 40, 360)]
    const line = [{ x: 0, y: 0 }, turned({ x: b, y: 0 }, a)]
    const bow = [0, 1, 2, 3, 4, 5, 6].map((n) => ({ x: n * 40, y: Math.sin((n / 6) * Math.PI) * between(r, 30, 60) }))
    add('line', `line ${i + 1}`, [i % 3 === 0 ? curved(bow) : i % 3 === 1 ? line : [...line, { x: between(r, 0, 300), y: between(r, 0, 300) }]])
  }
  // Handwriting, up to the height of a card.
  for (const [name, text] of Object.entries(GLYPHS))
    for (const height of [between(r, 16, 34), between(r, 34, 64)]) add('letter', `${name}, ${Math.round(height)} px`, glyphCorners(text, height, r))
  for (const [name, text] of Object.entries(NUMBERS))
    for (const height of [between(r, 16, 34), between(r, 34, 64)]) add('number', `${name}, ${Math.round(height)} px`, glyphCorners(text, height, r))
  for (let i = 0; i < 16; i++) {
    const s = between(r, 30, 200)
    const plus = i % 2 === 0
    add('cross', `${plus ? 'plus' : 'cross'}, ${Math.round(s)} px`, [
      plus
        ? [
            { x: s / 2, y: 0 },
            { x: s / 2, y: s },
          ]
        : [
            { x: 0, y: 0 },
            { x: s, y: s },
          ],
      plus
        ? [
            { x: 0, y: s / 2 },
            { x: s, y: s / 2 },
          ]
        : [
            { x: s, y: 0 },
            { x: 0, y: s },
          ],
    ])
  }
  for (let i = 0; i < 24; i++) {
    const size = between(r, 60, 260)
    const zigzag = Array.from({ length: 9 }, (_, n) => ({ x: (n * size) / 8, y: n % 2 === 0 ? 0 : size * between(r, 0.2, 0.6) }))
    const loops = Array.from({ length: 90 }, (_, n) => ({ x: n * size * 0.012 + Math.cos(n / 4) * size * 0.2, y: Math.sin(n / 4) * size * 0.25 }))
    const wild = Array.from({ length: 12 }, () => ({ x: between(r, 0, size), y: between(r, 0, size) }))
    const twice = [...circleCorners(size, size * 0.8, r), ...circleCorners(size * 1.1, size * 0.9, r)]
    add('scribble', `${['zigzag', 'loops', 'wild', 'ring twice'][i % 4]}, ${Math.round(size)} px`, [[zigzag, loops, curved(wild), twice][i % 4] as Point[]])
  }
  return out
}
