import { plannedConnections } from '../board/planned'
import type { Board, BoardConnection } from '../board/schema'

/** What a board says about its connections, worked out once for each board. */
const reading = new WeakMap<Board, ReturnType<typeof read>>()
const readOf = (board: Board) => {
  const known = reading.get(board)
  if (known) return known
  const fresh = read(board)
  reading.set(board, fresh)
  return fresh
}

function read(board: Board) {
  const byId = new Map(board.relationships.map((r) => [r.id, r]))
  const planned = plannedConnections(board)
  const steps = new Map<string, number>()
  for (const s of board.scenarios) for (const step of s.steps) for (const id of step.highlight) steps.set(id, (steps.get(id) ?? 0) + 1)
  // Built before planned, then in more walkthrough steps, then the shorter name, then the board's order.
  const tells = (r: BoardConnection, than: BoardConnection) =>
    Number(planned.has(than.id)) - Number(planned.has(r.id)) || (steps.get(r.id) ?? 0) - (steps.get(than.id) ?? 0) || than.label.length - r.label.length
  /** The words of connections that share a label: the most telling one's name, then ` +n` for the n others. */
  const say = (ids: readonly string[]): { id: string; text: string } | undefined => {
    const group = ids.flatMap((id) => byId.get(id) ?? [])
    const lead = group.reduce<BoardConnection | undefined>((best, r) => (best === undefined || tells(r, best) > 0 ? r : best), undefined)
    return (
      lead && {
        id: lead.id,
        text: group.length > 1 ? `${lead.label} +${group.length - 1}` : lead.label,
      }
    )
  }
  return { planned, say }
}

/** The words a bundle of connections carries on the far view: the most telling name, then ` +n` for the n others. */
export const bundleLabel = (board: Board, ids: readonly string[]): string => readOf(board).say(ids)?.text ?? ''

/** A bundle is planned, and drawn dashed, when every connection in it is. */
export const bundlePlanned = (board: Board, ids: readonly string[]): boolean => ids.length > 0 && ids.every((id) => readOf(board).planned.has(id))

/**
 * What each connection draws as its label on the map. Connections between the same two parts, either way, share one:
 * the most telling one's name, then ` +n` for the n others. The others of the pair draw none, and have an empty text.
 */
export function lineWords(board: Board): Map<string, string> {
  const pairs = new Map<string, string[]>()
  for (const r of board.relationships) {
    const key = r.from < r.to ? `${r.from}|${r.to}` : `${r.to}|${r.from}`
    pairs.set(key, [...(pairs.get(key) ?? []), r.id])
  }
  const words = new Map(board.relationships.map((r) => [r.id, '']))
  const { say } = readOf(board)
  for (const ids of pairs.values()) {
    const lead = say(ids)
    if (lead) words.set(lead.id, lead.text)
  }
  return words
}
