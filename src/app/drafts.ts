import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { newId } from '../layer/edits'
import type { Layer } from '../layer/model'
import { cachedDrafts, draftScope, dropDraft, isDraft, readDrafts, subscribeDrafts, writeDraft, type Draft } from '../workspace/drafts'
import { useAppStore } from './store'

// What the panel needs of the drafts, so it does not reach into where they are kept.
export { draftScope, dropDraft, isDraft, readDrafts, writeDraft, type Draft } from '../workspace/drafts'

/** The drafts of the open board, and where they are kept. */
export function useDrafts(): { scope: string; drafts: readonly Draft[] } {
  const scope = useAppStore((s) => (s.board ? draftScope(s.place, s.board.id) : ''))
  const read = useCallback(() => cachedDrafts(scope), [scope])
  return { scope, drafts: useSyncExternalStore(subscribeDrafts, read) }
}

const storedText = (scope: string, key: string) => readDrafts(scope).find((d) => d.key === key)?.text

/**
 * The draft of one field, among those that `matches` picks. Words typed in the field are what it shows, so another window
 * cannot replace or remove them: when it does so in the storage, they are kept again under a key of their own. A field with no
 * words of its own shows the draft that waits for it. `shown` is what the field shows: it writes over, and drops, only that.
 */
export function useFieldDraft(matches: (draft: Draft) => boolean) {
  const { scope, drafts } = useDrafts()
  const [own, setOwn] = useState<{ scope: string; draft: Draft }>()
  const mine = own && own.scope === scope && matches(own.draft) ? own.draft : undefined
  if (own && !mine) setOwn(undefined)
  const draft = mine ?? drafts.find(matches)

  useEffect(() => {
    if (!own || !isDraft(own.draft.text, own.draft.edit?.start)) return
    const keep = (event: StorageEvent) => {
      if (event.key !== own.scope + own.draft.key || storedText(own.scope, own.draft.key) === own.draft.text) return
      const next = { ...own.draft, key: newId('note') }
      writeDraft(own.scope, next)
      setOwn({ scope: own.scope, draft: next })
    }
    window.addEventListener('storage', keep)
    return () => window.removeEventListener('storage', keep)
  }, [own])

  function write(shown: string, next: Omit<Draft, 'key' | 'at'>) {
    const stored = draft && storedText(scope, draft.key)
    const ours = draft !== undefined && (stored === undefined || stored === shown)
    const value = { ...next, key: ours ? draft.key : newId('note'), at: draft?.at ?? Date.now() }
    if (isDraft(next.text, next.edit?.start)) writeDraft(scope, value)
    else if (stored === shown && ours) dropDraft(scope, value.key)
    setOwn({ scope, draft: value })
  }

  function drop(shown: string) {
    if (draft && storedText(scope, draft.key) === shown) dropDraft(scope, draft.key)
    setOwn(undefined)
  }

  /** Takes the draft with this key, as a press on it in Review asks. */
  function take(key: string) {
    const found = drafts.find((d) => d.key === key)
    if (found) setOwn({ scope, draft: found })
  }

  return { draft, write, drop, take, clear: () => setOwn(undefined) }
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
