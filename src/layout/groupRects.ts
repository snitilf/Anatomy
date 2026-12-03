import type { Board } from '../board/schema'
import { placeCards, type CardPlacement } from './cards'
import type { Rect } from './geometry'

/** The cards of the parts of each group, where the map draws them. */
export interface GroupRects {
  /** By group ID, in the order of the board. */
  byGroup: ReadonlyMap<string, readonly Rect[]>
  /** The parts that are in no group. Kept apart from `byGroup`, so a group may have any ID. */
  ungrouped: readonly Rect[]
}

// Placing the cards is work, and every marker of a page asks for it, so the last answer is kept. It is the answer for the board
// and for the places, sizes and held places of the layer: a note, a selection or a walkthrough step changes none of them.
let last: { board: Board; placement: CardPlacement; rects: GroupRects } | undefined

const same = (a: CardPlacement, b: CardPlacement) => a.positions === b.positions && a.sizes === b.sizes && a.placed === b.placed

/**
 * Where the parts of each group stand on the map: the board's layout, the cards the user moved or resized, and the places the map holds.
 * It is the same placement as the map, so a marker is the group in small. It reads no layout of the page.
 */
export function groupRects(board: Board, placement: CardPlacement): GroupRects {
  if (last && last.board === board && same(last.placement, placement)) return last.rects
  const cards = placeCards(board, placement)
  const byGroup = new Map<string, Rect[]>(board.groups.map((g) => [g.id, []]))
  const ungrouped: Rect[] = []
  for (const part of board.components) {
    const rect = cards[part.id]
    if (!rect) continue
    const group = part.group === undefined ? undefined : byGroup.get(part.group)
    ;(group ?? ungrouped).push(rect)
  }
  const rects = { byGroup, ungrouped }
  last = { board, placement: { positions: placement.positions, sizes: placement.sizes, placed: placement.placed }, rects }
  return rects
}
