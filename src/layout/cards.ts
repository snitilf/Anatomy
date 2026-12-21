import type { Board } from '../board/schema'
import { ruledWidth } from '../canvas/textMeasure'
import { autoLayout } from './autoLayout'
import { placeBeside } from './beside'
import { overlaps, type Point, type Rect, type Size } from './geometry'
import { groupAreas } from './groupArea'
import { pushApart } from './push'

export { groupAreas } from './groupArea'

/** Card sizes, all on the 8 px grid. A card the user has not resized is exactly as tall as its text, within these. */
export const CARD_WIDTH = 240
/** A card as tall as one line of a name: padding, a 20 px line, snapped up to the grid. */
export const CARD_MIN: Readonly<Size> = { width: 224, height: 48 }
export const CARD_MAX: Readonly<Size> = { width: 480, height: 320 }
/** The size a card has where its text is not known: a name and two lines under it. */
export const CARD_SIZE: Readonly<Size> = { width: CARD_WIDTH, height: 112 }
export const GRID = 8

/** What a card shows, in pixels. The card styles use the same numbers. */
export const CARD_TEXT = {
  padX: 14,
  padY: 12,
  gap: 4,
  /** The name: 13 px medium on a 20 px line. */
  nameLine: 20,
  nameSize: 13,
  /** The sentence: 12 px regular on a 16 px line. */
  summaryLine: 16,
  /** At most this many lines of sentences on a card that was not resized. */
  summaryLines: 3,
} as const

/** What the user changed about where cards sit and how big they are, and where the map last held them. All keyed by component ID. */
export interface CardPlacement {
  positions: Readonly<Record<string, Point>>
  sizes: Readonly<Record<string, Size>>
  /** Where each card was drawn when the map last had to hold still (`placed` in the layer). A card with a place here keeps it. */
  placed?: Readonly<Record<string, Rect>> | undefined
}

const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)

/**
 * The lines a text wraps to in a width: words fill a line, and a word wider than a line breaks where it must. `measure` is
 * the width of a character. One pass over the text.
 */
export function wrapLines(text: string, width: number, measure: (char: string) => number): string[] {
  const space = measure(' ')
  const lines: string[] = []
  let line = ''
  let used = 0
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let size = 0
    for (const char of word) size += measure(char)
    if (used > 0 && used + space + size <= width) {
      line += ` ${word}`
      used += space + size
      continue
    }
    if (used > 0) lines.push(line)
    line = ''
    used = 0
    for (const char of word) {
      const w = measure(char)
      if (used > 0 && used + w > width) {
        lines.push(line)
        line = ''
        used = 0
      }
      line += char
      used += w
    }
  }
  lines.push(line)
  return lines
}

/** The width of a character of a name: 13 px medium. */
const nameWidth = (char: string) => (ruledWidth(char, 'title') * CARD_TEXT.nameSize) / 12
/** The width of a character of a sentence: 12 px regular. */
const sentenceWidth = (char: string) => ruledWidth(char, 'label')

/** The width of a word of a name at its size. */
export function nameWordWidth(word: string): number {
  let width = 0
  for (const char of word) width += nameWidth(char)
  return width
}

/** The room for text across a card of this width. */
const across = (width: number) => width - CARD_TEXT.padX * 2

/** How many lines a name takes in a card of this width, with the name drawn `scale` times larger. */
export function nameLineCount(label: string, width: number, scale = 1): number {
  return wrapLines(label, across(width) / scale, nameWidth).length
}

/** How many lines a text takes in a card of this width. */
export function sentenceLines(text: string, width: number): number {
  return wrapLines(text, across(width), sentenceWidth).length
}

/** Where each sentence of a text ends: after `.`, `!` or `?` followed by a space or the end, or at the end of the text. */
function sentenceEnds(text: string): number[] {
  const ends = [...text.matchAll(/[.!?]+(?=\s|$)/g)].map((m) => m.index + m[0].length)
  const last = text.trimEnd().length
  if (last > (ends.at(-1) ?? 0)) ends.push(last)
  return ends
}

/**
 * The text a card shows under its name: the longest run of whole sentences from the start of the summary that fits in
 * `lines` lines at the card's width. It is `''` when not even the first sentence fits. A sentence is never cut.
 */
export function cardText(summary: string, width: number, lines: number): string {
  if (lines < 1) return ''
  const ends = sentenceEnds(summary)
  for (let i = ends.length - 1; i >= 0; i--) {
    const text = summary.slice(0, ends[i])
    if (sentenceLines(text, width) <= lines) return text
  }
  return ''
}

export const snap = (value: number, grid = GRID) => Math.round(value / grid) * grid
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** Keeps a size inside the card limits, on the grid. */
export function clampSize(size: Size): Size {
  return {
    width: clamp(snap(size.width), CARD_MIN.width, CARD_MAX.width),
    height: clamp(snap(size.height), CARD_MIN.height, CARD_MAX.height),
  }
}

const natural = new Map<string, Size>()

/**
 * The size of a card the user has not resized: the standard width, and exactly as tall as its text, on the grid. A card with no
 * sentence has no text to measure the height by: it takes its box from the layout, so its name has the room it needs at every zoom.
 */
export function contentSize(c: { label: string; summary: string }): Size {
  const key = `${c.label}\u0000${c.summary}`
  const known = natural.get(key)
  if (known) return known
  const text = cardText(c.summary, CARD_WIDTH, CARD_TEXT.summaryLines)
  if (!text) {
    const box = layoutSize(c)
    natural.set(key, box)
    return box
  }
  const body = text ? CARD_TEXT.gap + sentenceLines(text, CARD_WIDTH) * CARD_TEXT.summaryLine : 0
  const height = CARD_TEXT.padY * 2 + nameLineCount(c.label, CARD_WIDTH) * CARD_TEXT.nameLine + body
  const size = {
    width: CARD_WIDTH,
    height: clamp(Math.ceil(height / GRID) * GRID, CARD_MIN.height, CARD_MAX.height),
  }
  if (natural.size > 2000) natural.clear()
  natural.set(key, size)
  return size
}

/**
 * The layout keeps its own ruler: the size a card had before cards were drawn as tall as their text. Every place the layout
 * decides (the layered layout, pushing apart, placing beside, free place, tidy) uses it, so a card sits where it always sat and
 * is only drawn shorter. A wider font moves no card.
 */
const LAYOUT = { titleLine: 20, titleChar: 7.1, summaryLine: 18, summaryChar: 6.3, titleLines: 2, min: 112 } as const

/** Lines a text takes in a width at an average character width, words filling a line and long words breaking where they must. */
function layoutLines(text: string, width: number, charWidth: number): number {
  const perLine = Math.max(1, Math.floor(width / charWidth))
  let lines = 1
  let used = 0
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const size = Array.from(word).length
    if (used > 0 && used + 1 + size <= perLine) {
      used += 1 + size
      continue
    }
    if (used > 0) lines++
    // A long word breaks into full lines, and its last piece starts the next.
    lines += Math.floor((size - 1) / perLine)
    used = size - Math.floor((size - 1) / perLine) * perLine
  }
  return lines
}

const laid = new Map<string, Size>()

/** The size the layout gives a card that the user has not resized. */
export function layoutSize(c: { label: string; summary: string }): Size {
  const key = `${c.label}\u0000${c.summary}`
  const known = laid.get(key)
  if (known) return known
  const inner = CARD_WIDTH - CARD_TEXT.padX * 2
  const title = Math.min(LAYOUT.titleLines, layoutLines(c.label, inner, LAYOUT.titleChar))
  const summary = Math.min(CARD_TEXT.summaryLines, layoutLines(c.summary, inner, LAYOUT.summaryChar))
  const height = CARD_TEXT.padY * 2 + title * LAYOUT.titleLine + CARD_TEXT.gap + summary * LAYOUT.summaryLine
  const size = { width: CARD_WIDTH, height: clamp(Math.ceil(height / GRID) * GRID, LAYOUT.min, CARD_MAX.height) }
  if (laid.size > 2000) laid.clear()
  laid.set(key, size)
  return size
}

/**
 * How far below the top of the box the layout gave it a card is drawn: a card that is shorter than its box sits in the middle of
 * it, so the cards of a row keep one middle line and the lines that join them stay level. A card the user resized has no offset.
 */
function middle(c: { label: string; summary: string }, sizes: Readonly<Record<string, Size>>, id: string): number {
  return own(sizes, id) ? 0 : (layoutSize(c).height - contentSize(c).height) / 2
}

/**
 * The rects with every card the user has not resized at the size the layout gives it. A card the layout placed (centered)
 * is drawn in the middle of its box, so the box has the same middle line, and the others keep their top left corner.
 */
export function laidRects(
  board: Board,
  rects: Readonly<Record<string, Rect>>,
  sizes: Readonly<Record<string, Size>>,
  centered: (id: string) => boolean,
): Record<string, Rect> {
  const out = { ...rects }
  for (const c of board.components) {
    const r = out[c.id]
    if (r && !own(sizes, c.id)) out[c.id] = { ...r, ...layoutSize(c), y: centered(c.id) ? r.y - middle(c, sizes, c.id) : r.y }
  }
  return out
}

/** How many lines of sentences fit under the whole name on a card of this size. A card the user made small may hold none. */
export function summaryRoom(c: { label: string }, size: Size): number {
  const room = size.height - CARD_TEXT.padY * 2 - nameLineCount(c.label, size.width) * CARD_TEXT.nameLine - CARD_TEXT.gap
  return Math.max(0, Math.floor(room / CARD_TEXT.summaryLine))
}

/** The last layered layout. It depends only on the board and the natural sizes, and a resize or a drop leaves both alone. */
let lastLayout: { board: Board; key: string; auto: Record<string, Point> } | undefined

function layered(board: Board, natural: ReadonlyMap<string, Size>, unplaced: ReadonlySet<string>): Record<string, Point> {
  const key = board.components.map((c) => `${c.id}:${natural.get(c.id)?.width}x${natural.get(c.id)?.height}`).join('|')
  if (lastLayout && lastLayout.board === board && lastLayout.key === key) return lastLayout.auto
  const auto = autoLayout(board, (id) => natural.get(id) ?? { ...CARD_SIZE }, unplaced)
  lastLayout = { board, key, auto }
  return auto
}

/** Room between cards the board placed and the block of cards the layout adds next to them. */
const BESIDE_GAP = 160

/**
 * Where every card sits and how big it is. A position the user set wins, then the board's position, then the place the
 * map last held the card at (`placed`), then the layered layout. When no card has a held place, the layout places every
 * card: when no card has a board position either it places them all, and when some do, the rest are laid out as a block
 * to the right of them. A card the layout placed never stays under a card with a fixed position: it is pushed aside.
 * When cards have held places, the layout does not run: those cards stay, and a card without one is placed beside a
 * neighbor (`placeBeside`), so a new revision never reshuffles the map.
 */
export function placeCards(board: Board, placement: CardPlacement): Record<string, Rect> {
  const sizes = new Map<string, Size>()
  for (const c of board.components) {
    const size = own(placement.sizes, c.id)
    sizes.set(c.id, size ? { width: size.width, height: size.height } : contentSize(c))
  }
  const sizeOf = (id: string) => sizes.get(id) ?? { ...CARD_SIZE }
  const held = placement.placed
  if (held && holds(board, held)) return placeHeld(board, placement, held, sizeOf).rects

  const out: Record<string, Rect> = {}
  const fixed = new Set<string>()
  const boardPlaced: Rect[] = []
  const pending = new Set<string>()
  for (const c of board.components) {
    if (c.position) boardPlaced.push({ ...c.position, ...(own(placement.sizes, c.id) ?? layoutSize(c)) })
    if (!c.position && !own(placement.positions, c.id)) pending.add(c.id)
  }

  let auto: Record<string, Point> = {}
  if (pending.size > 0) {
    // Every card without a board position takes part in the layout, so a card the user moved keeps its neighbors in flow.
    // It uses the size each card has before the user resizes it, so a resize never moves the other cards around.
    const unplaced = new Set(board.components.filter((c) => !c.position).map((c) => c.id))
    const natural = new Map(board.components.map((c) => [c.id, layoutSize(c)]))
    auto = layered(board, natural, unplaced)
    if (boardPlaced.length > 0) {
      const right = Math.max(...boardPlaced.map((r) => r.x + r.width))
      const top = Math.min(...boardPlaced.map((r) => r.y))
      auto = Object.fromEntries(Object.entries(auto).map(([id, p]) => [id, { x: p.x + right + BESIDE_GAP, y: p.y + top }]))
    }
  }

  for (const c of board.components) {
    const at = own(placement.positions, c.id) ?? c.position ?? auto[c.id] ?? { x: 0, y: 0 }
    out[c.id] = { x: at.x, y: at.y + (pending.has(c.id) ? middle(c, placement.sizes, c.id) : 0), ...sizeOf(c.id) }
    if (!pending.has(c.id)) fixed.add(c.id)
  }
  if (pending.size === 0 || fixed.size === 0) return out

  // Only the auto-placed cards move, so the fixed ones are the obstacles.
  const groupOf = new Map(board.components.map((c) => [c.id, c.group]))
  const ruled = laidRects(board, out, placement.sizes, (id) => pending.has(id))
  const pushed = pushApart(ruled, fixed, { groupOf: (id) => groupOf.get(id), areas: groupAreas(board, ruled) })
  for (const c of board.components) {
    const r = out[c.id]
    const p = pushed[c.id]
    if (r && p && pending.has(c.id)) out[c.id] = { ...r, x: p.x, y: p.y + middle(c, placement.sizes, c.id) }
  }
  return out
}

/**
 * The cards of a map that holds still. Every card keeps the place the user, the board, or the map gave it. A card that its
 * new text made larger than its held place pushes aside the held cards it now covers, so cards never overlap. The cards
 * with no place yet, which a revision added, go beside a neighbor, clear of every card and of the places the removed parts
 * had (their ghosts).
 */
function placeHeld(
  board: Board,
  placement: CardPlacement,
  held: Readonly<Record<string, Rect>>,
  sizeOf: (id: string) => Size,
): { rects: Record<string, Rect>; crowded: string[] } {
  const out: Record<string, Rect> = {}
  const pending: string[] = []
  const free = new Set<string>()
  for (const c of board.components) {
    const kept = own(held, c.id)
    const at = own(placement.positions, c.id) ?? c.position ?? kept
    if (!at) {
      pending.push(c.id)
      continue
    }
    out[c.id] = { x: at.x, y: at.y, ...sizeOf(c.id) }
    if (!own(placement.positions, c.id) && !c.position) free.add(c.id)
  }
  const grown = [...free].filter((id) => {
    const was = own(held, id) as Rect
    const now = out[id] as Rect
    return now.width > was.width || now.height > was.height
  })
  if (grown.length > 0) {
    const covered = new Set([...free].filter((id) => !grown.includes(id) && grown.some((g) => overlaps(out[g] as Rect, out[id] as Rect))))
    if (covered.size > 0) {
      const groupOf = new Map(board.components.map((c) => [c.id, c.group]))
      const pinned = new Set(Object.keys(out).filter((id) => !covered.has(id)))
      const pushed = pushApart(out, pinned, { groupOf: (id) => groupOf.get(id), areas: groupAreas(board, out) })
      for (const [id, p] of Object.entries(pushed)) {
        const r = out[id]
        if (r && covered.has(id)) out[id] = { ...r, x: p.x, y: p.y }
      }
    }
  }
  if (pending.length === 0) return { rects: out, crowded: [] }
  const ids = new Set(board.components.map((c) => c.id))
  const ghosts = Object.entries(held)
    .filter(([id]) => !ids.has(id))
    .map(([, r]) => r)
  const byId = new Map(board.components.map((c) => [c.id, c]))
  const boxOf = (id: string) => {
    const c = byId.get(id)
    return own(placement.sizes, id) ?? (c ? layoutSize(c) : sizeOf(id))
  }
  const beside = placeBeside(
    board,
    laidRects(board, out, placement.sizes, () => false),
    pending,
    boxOf,
    ghosts,
  )
  for (const [id, p] of Object.entries(beside.at)) {
    const c = byId.get(id)
    out[id] = { x: p.x, y: p.y + (c ? middle(c, placement.sizes, id) : 0), ...sizeOf(id) }
  }
  return { rects: out, crowded: beside.crowded }
}

/** The map holds still once any card of the board has a held place, whatever the user moved since. */
const holds = (board: Board, held: Readonly<Record<string, Rect>>) => board.components.some((c) => own(held, c.id))

/**
 * `placeCards`, and the parts of a group that found no free spot near their group, so their group's area reaches over
 * another group. A revision that has any lays the board out again instead (`placeRevision`).
 */
export function placeKept(board: Board, placement: CardPlacement): { rects: Record<string, Rect>; crowded: string[] } {
  const held = placement.placed
  if (!held || !holds(board, held)) return { rects: placeCards(board, placement), crowded: [] }
  const sizes = new Map(board.components.map((c) => [c.id, own(placement.sizes, c.id) ?? contentSize(c)]))
  return placeHeld(board, placement, held, (id) => sizes.get(id) ?? { ...CARD_SIZE })
}
