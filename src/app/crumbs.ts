import type { Board } from '../board/schema'
import { hueOf } from '../board/hue'
import { bundleGroups } from '../canvas/bundles'
import { bundleWords } from '../canvas/bundleWords'
import type { Selection } from './state'

export interface Trail {
  /** The group the selected part sits in, with its hue on the map. A connection and a bundle have none. */
  group?: { id: string; label: string; hue: number }
  /** The part, the box or the line, by the name the sidebar gives it. A box has its own hue. */
  last: { label: string; kind: 'part' | 'line' | 'bundle' } | { label: string; kind: 'group'; id: string; hue: number }
}

/**
 * The trail in the top bar, after the name of the board and the places: where the selection sits. Nothing for the board itself, a drawing,
 * or something that is no longer on the board.
 */
export function trailOf(board: Board, selection: Selection | undefined): Trail | undefined {
  if (!selection || selection.type === 'board' || selection.type === 'mark') return undefined
  if (selection.type === 'component') {
    const part = board.components.find((c) => c.id === selection.id)
    if (!part) return undefined
    const place = board.groups.findIndex((g) => g.id === part.group)
    const group = board.groups[place]
    return { ...(group ? { group: { id: group.id, label: group.label, hue: hueOf(place) } } : {}), last: { label: part.label, kind: 'part' } }
  }
  if (selection.type === 'group') {
    const place = board.groups.findIndex((g) => g.id === selection.id)
    const group = board.groups[place]
    return group ? { last: { label: group.label, kind: 'group', id: group.id, hue: hueOf(place) } } : undefined
  }
  if (selection.type === 'bundle') {
    const pair = bundleGroups(board).find((p) => p.a === selection.a && p.b === selection.b)
    return pair ? { last: { label: bundleWords(board, pair).title, kind: 'bundle' } } : undefined
  }
  const line = board.relationships.find((r) => r.id === selection.id)
  return line ? { last: { label: line.label, kind: 'line' } } : undefined
}
