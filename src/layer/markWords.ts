import type { Board } from '../board/schema'
import type { ArrowEnd, Mark } from './model'

/** What the user calls each kind of mark: on the map, in the sidebar, in a delete toast, and in an exported image. */
export const MARK_WORDS: Record<Mark['kind'], string> = {
  stroke: 'Drawing',
  ellipse: 'Circle',
  arrow: 'Arrow',
}

/** What an end of an arrow is on. A part that left the board has the name that it had on the board before, `was`. */
export function endName({ on }: ArrowEnd, board: Board, was: Board | undefined): string | undefined {
  if (!on) return undefined
  const nameIn = (b: Board | undefined) => (on.type === 'component' ? b?.components : b?.groups)?.find((x) => x.id === on.id)?.label
  return nameIn(board) ?? nameIn(was) ?? on.id
}

/** The name of a mark: its kind, and for an arrow the two things that it joins, such as `Tool use to Tokenizer`. */
export function markName(mark: Mark, board: Board, was?: Board): string {
  if (mark.kind !== 'arrow') return MARK_WORDS[mark.kind]
  const [from, to] = [endName(mark.from, board, was), endName(mark.to, board, was)]
  if (from !== undefined && to !== undefined) return `${from} to ${to}`
  return from !== undefined ? `Arrow from ${from}` : to !== undefined ? `Arrow to ${to}` : MARK_WORDS.arrow
}

/** What a screen reader calls a mark on the map. `X to Y` alone could be a connection of the agent. */
export const spokenMark = (mark: Mark, board: Board): string =>
  mark.kind === 'arrow' && mark.from.on && mark.to.on ? `Arrow, ${markName(mark, board)}` : markName(mark, board)
