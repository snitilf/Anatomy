import type { Board } from '../board/schema'

/** A walkthrough of the list. */
export interface StartEntry {
  key: string
  /** The scenario id. */
  id: string
  title: string
  steps: number
  /** What it is about, in one sentence. */
  says: string
}

/** The first sentence of a text. */
function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const end = /[.!?](?=\s+[\p{Lu}\p{N}"'(])/u.exec(flat)
  return end ? flat.slice(0, end.index + 1) : flat
}

/** The walkthroughs of the board as the panel and the Overview list them. */
export function startEntries(board: Board): StartEntry[] {
  return board.scenarios.map((s): StartEntry => ({
    key: `walk:${s.id}`,
    id: s.id,
    title: s.title,
    steps: s.steps.length,
    says: firstSentence(s.summary ?? s.steps[0]?.caption ?? ''),
  }))
}
