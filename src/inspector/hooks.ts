import type { RefObject } from 'react'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { useCommands } from '../commands/context'
import type { Target } from '../layer/model'
import { flowRows, type Side } from './flowRows'

/** Whether a group is open. The choice is kept per group name in this browser. */
export function useGroup(name: string, defaultOpen: boolean): readonly [boolean, () => void] {
  const ui = useUiApi()
  const open = useUi((u) => u.shown[name] ?? u.groups[name] ?? defaultOpen)
  return [open, () => ui.setGroup(name, !open)] as const
}

/** The name that the choice of the user on a list of notes is kept by. The notes on the board start closed, so they have one of their own. */
export const notesGroup = (target: Target) => (target.type === 'step' ? 'step-notes' : target.type === 'board' ? 'board-notes' : 'notes')

/** The plain inputs and outputs a part lists that no connection names. They read as prose, in the explanation. */
export function usePlainInputsOutputs(partId: string): Record<Side, string[]> {
  const board = useAppStore((s) => s.board)
  if (!board) return { in: [], out: [] }
  const rows = flowRows(board, partId)
  const plain = (side: Side) => rows[side].filter((row) => row.part === undefined).map((row) => row.what)
  return { in: plain('in'), out: plain('out') }
}

/**
 * Where focus goes when Still true, Attach to, or Delete takes an item out of its list: the next row, else the row before,
 * else the group's heading, else the panel's. An item that stays, such as a note in the Details panel, keeps it.
 * Call it before the change, while the list is as it was. What it returns moves the focus, once the change is on the page.
 */
export function useHandFocusOn(item: RefObject<HTMLElement | null>) {
  const { context } = useCommands()
  return () => {
    const row = item.current
    const group = row?.closest('section')
    const rows: Element[] = [...(group?.querySelectorAll('li') ?? [])]
    const at = row ? rows.indexOf(row) : -1
    const next = rows[at + 1] ?? rows[at - 1]
    // An item that stays gives focus to `own`, a button in its row.
    return (own = 'button') =>
      context().shell.keepFocus(
        () => (row?.isConnected ? row.querySelector<HTMLElement>(own) : next?.querySelector('button')) ?? group?.querySelector<HTMLElement>('h3 button'),
      )
  }
}
