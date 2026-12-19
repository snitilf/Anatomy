import type { Board } from './schema'

/** The parts a walkthrough step frames: the ones it names, and both ends of each connection it names. */
export function focusParts(board: Board, highlight: readonly string[]): string[] {
  const parts = new Set<string>()
  const components = new Set(board.components.map((c) => c.id))
  for (const id of highlight) {
    if (components.has(id)) parts.add(id)
    const r = board.relationships.find((x) => x.id === id)
    if (r) {
      parts.add(r.from)
      parts.add(r.to)
    }
  }
  return [...parts]
}
