import type { Selection } from '../app/state'
import type { UserItem, Target } from '../layer/model'
import { must } from '../util/must.ts'

/** What a note's target selects on the map. A step is not something the map selects: it is played. */
export function selectionOfTarget(target: Target): Selection {
  return target.type === 'board' || target.type === 'step' ? { type: 'board' } : { type: target.type, id: target.id }
}

/** Where an item sits, so a press on it selects that on the map. */
export function selectionOf(entry: UserItem): Selection {
  switch (entry.type) {
    case 'note':
      return selectionOfTarget(entry.item.target)
    default:
      return { type: entry.type, id: entry.item.id }
  }
}

/** Whether two selections point at the same thing. An item never selects a bundle, so the ids settle it. */
export const sameSelection = (a: Selection | undefined, b: Selection): boolean =>
  a !== undefined && a.type === b.type && (a.type === 'board' || a.id === (b as { id: string }).id)

/** The item one step forward or back from `current` in the pending list, wrapping at both ends. Without one, forward starts at the first item and back at the last. */
export function stepAnswer(pending: readonly UserItem[], current: string | undefined, move: 1 | -1): UserItem | undefined {
  if (pending.length === 0) return undefined
  const at = current === undefined ? -1 : pending.findIndex((e) => e.item.id === current)
  const from = at < 0 ? (move > 0 ? -1 : 0) : at
  return must(pending[(from + move + pending.length) % pending.length])
}
