import { useState, type FocusEvent } from 'react'
import type { Selection } from '../app/state'
import { overviewMemory } from './memory'

/** What a row stands for on the board: the part or connection the sidebar shows when the row is selected. */
export type RowSelection = { type: 'component' | 'proposal' | 'relationship' | 'link'; id: string }

export function isSelected(selection: Selection | undefined, row: RowSelection | undefined): boolean {
  return row !== undefined && selection !== undefined && selection.type === row.type && 'id' in selection && selection.id === row.id
}

/** The one row a Tab lands on: the row last used if it is in this table, or the first. */
export function useRoving(boardId: string, keys: readonly string[]) {
  const [focused, setFocused] = useState<string | undefined>(undefined)
  const current = focused ?? overviewMemory(boardId).row
  const stop = current && keys.includes(current) ? current : keys[0]
  return {
    current,
    stop,
    onFocus(event: FocusEvent<HTMLElement>) {
      const key = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset.row
      if (key) setFocused(key)
    },
  }
}
