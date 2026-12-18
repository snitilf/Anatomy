import type { Board } from '../board/schema'

export interface PickerItem {
  value: string
  label: string
  group?: string
}

/** Every part on the map as picker rows. */
export function partItems(board: Board, exclude?: string): PickerItem[] {
  return board.components.filter((c) => c.id !== exclude).map((c) => ({ value: c.id, label: c.label, group: 'Parts' }))
}
