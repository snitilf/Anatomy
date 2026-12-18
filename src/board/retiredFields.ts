import { jsonObject } from '../util/json.ts'

// A part of a board written for an older version of Anatomy may hold `lesson`, which the schema does not have and nothing
// reads. Such a board still opens, with a warning, and `fmt --fix` takes the field out. Every other unknown field stays a
// problem (ADR 0015).

/** The board without the old field, and the index in `components` of each part that had it. The input is never changed. */
export function withoutRetiredFields(data: unknown): { data: unknown; parts: number[] } {
  const parts: number[] = []
  const board = jsonObject(data)
  if (!board || !Array.isArray(board.components)) return { data, parts }
  const components = (board.components as unknown[]).map((entry, i) => {
    const part = jsonObject(entry)
    if (!part || !Object.hasOwn(part, 'lesson')) return entry
    parts.push(i)
    // A rest element defines own properties, so a "__proto__" key stays data.
    const { lesson: _, ...rest } = part
    return rest
  })
  return { data: { ...board, components }, parts }
}
