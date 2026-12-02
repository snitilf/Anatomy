import { Position } from '@xyflow/react'
import type { Side } from './buildGraph'

/** The React Flow position of each side of a card. Only the map imports this file, so React Flow stays out of the first script. */
export const SIDE_POSITION: Record<Side, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
}
