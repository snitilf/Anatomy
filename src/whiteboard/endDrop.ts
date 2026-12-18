import type { LayerAction } from '../app/state'
import type { Board } from '../board/schema'
import type { Point } from '../layout/geometry'
import type { Layer } from '../layer/model'

/** One end of a connection on the map that the user can drag to another part. */
export interface EndRef {
  id: string
  end: 'from' | 'to'
}

/** Where a dragged end was let go: the board point, and the part under the pointer, if any. */
export interface Drop {
  at: Point
  part?: string | undefined
}

/** The parts a connection joins now, with the user's moved ends applied. */
export function connectionEnds(board: Board, layer: Layer, id: string): { from: string; to: string } | undefined {
  const r = board.relationships.find((x) => x.id === id)
  if (!r) return undefined
  const edit = layer.reconnects.find((x) => x.relationshipId === id)
  return { from: edit?.from ?? r.from, to: edit?.to ?? r.to }
}

/**
 * The change a dropped end makes, or undefined when it changes nothing. It must land on a part other than the one at the
 * connection's other end. An end dropped back on its original part removes the edit.
 */
export function endDropAction(ref: EndRef, drop: Drop, ctx: { board: Board; layer: Layer }, make: { id: string; now: Date }): LayerAction | undefined {
  const ends = connectionEnds(ctx.board, ctx.layer, ref.id)
  const part = drop.part
  if (!ends || part === undefined || part === ends.from || part === ends.to) return undefined
  return { type: 'reconnected', relationshipId: ref.id, end: ref.end, part, id: make.id, now: make.now }
}
