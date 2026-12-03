import { hueOf } from '../board/hue'

/**
 * What a marker stands for: a group, with the hue of its place on the board (1 to 4), the parts that are in no group, or the
 * parts that the user added. The three have their own forms, so none of them is told by its color alone.
 */
export type MarkerTarget = { form: 'group'; id: string; hue: number } | { form: 'ungrouped' } | { form: 'yours' }

/** The marker of a row of the parts list: `place` is where its group stands in `board.groups`, or -1 when it is not there. */
export function markerTarget(row: { key: string; yours: boolean }, place: number): MarkerTarget {
  if (row.yours) return { form: 'yours' }
  return place >= 0 ? { form: 'group', id: row.key, hue: hueOf(place) } : { form: 'ungrouped' }
}
