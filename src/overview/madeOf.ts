import { markerTarget, type MarkerTarget } from '../app/markerTarget'
import type { Board } from '../board/schema'

// Its own file: the lists load with the first script, and only the Overview page needs this.

/** A block of "What it is made of": a group with its parts, or the parts that are in no group. */
export interface Block {
  key: string
  /** The group's name. The parts of a board with no groups have none. */
  name?: string
  description?: string
  marker?: MarkerTarget
  parts: { id: string; label: string }[]
}

/** The groups of the board in their order, each with its parts, and then the parts that are in no group. */
export function madeOf(board: Board): Block[] {
  const blocks: Block[] = board.groups.map((g, place) => ({
    key: g.id,
    name: g.label,
    ...(g.description === undefined ? {} : { description: g.description }),
    marker: markerTarget({ key: g.id }, place),
    parts: board.components.filter((c) => c.group === g.id),
  }))
  const grouped = new Set(blocks.flatMap((b) => b.parts))
  const parts = board.components.filter((c) => !grouped.has(c))
  if (blocks.length === 0) return [{ key: 'parts', parts }]
  if (parts.length > 0) blocks.push({ key: 'no-group', name: 'Not in a group', marker: { form: 'ungrouped' }, parts })
  return blocks
}
