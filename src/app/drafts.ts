import { useCallback, useState, useSyncExternalStore } from 'react'
import type { Layer } from '../layer/model'
import { cachedDrafts, draftScope, subscribeDrafts, type Draft } from '../workspace/drafts'
import { useAppStore } from './store'

// What the panel needs of the drafts, so it does not reach into where they are kept.
export { draftScope, dropDraft, isDraft, readDrafts, writeDraft, type Draft } from '../workspace/drafts'

/** The drafts of the open board, and where they are kept. */
export function useDrafts(): { scope: string; drafts: readonly Draft[] } {
  const scope = useAppStore((s) => (s.board ? draftScope(s.place, s.board.id) : ''))
  const read = useCallback(() => cachedDrafts(scope), [scope])
  return { scope, drafts: useSyncExternalStore(subscribeDrafts, read) }
}

/** Whether a draft is of a note that is not saved anywhere yet: a new one, or one whose note or drawing is gone. */
export function isNewDraft(draft: Draft, layer: Pick<Layer, 'notes' | 'marks'>): boolean {
  const { edit } = draft
  return !edit || !(edit.item === 'note' ? layer.notes : layer.marks).some((x) => x.id === edit.id)
}

/** Whether a note's field is open: the user pressed Edit, or words not saved wait for it. `asked` is true for the press. */
export function useEditing(id: string) {
  const { drafts } = useDrafts()
  const [open, setOpen] = useState(() => drafts.some((d) => d.edit?.item === 'note' && d.edit.id === id))
  const [asked, setAsked] = useState(false)
  const setEditing = (editing: boolean) => {
    setOpen(editing)
    setAsked(editing)
  }
  return { editing: open, asked, setEditing }
}
