import { z } from 'zod'
import { LAYER_LIMITS } from '../layer/model'
import { target } from '../layer/schema'

// Words the user started and has not saved: a new note, or a change to a note or to the note of a drawing. A draft is not a
// note: it is not sent, not counted as unsent, and not written into layer.json. Each one is an entry of its own in the
// browser's storage, so it is still there after a reload, two windows do not replace each other's drafts, and an entry this
// version cannot read is left as it is.

const PREFIX = 'anatomy:draft:'

const draftValue = z.strictObject({
  /** When it was started, which is the order the drafts are listed in. */
  at: z.number(),
  kind: z.enum(['note', 'question']),
  target,
  text: z.string().max(LAYER_LIMITS.noteText),
  /** For a change to something saved: what it changes, and what that said when the field opened. */
  edit: z.strictObject({ item: z.enum(['note', 'mark']), id: z.string(), start: z.string() }).optional(),
})

export type Draft = z.infer<typeof draftValue> & { key: string }

/** Whether the words of a field are worth keeping: not blank, and not what was there when it opened. */
export const isDraft = (text: string, start = ''): boolean => text.trim() !== '' && text.trim() !== start.trim()

/** Where the drafts of one board are kept: by the folder, or the browser, and then by the board. */
export const draftScope = (place: string | undefined, board: string): string => `${PREFIX}${encodeURIComponent(place ?? '')}/${board}/`

/** What the storage would not take, by its storage key. It lasts as long as the page. */
const held = new Map<string, string>()
const lists = new Map<string, readonly Draft[]>()
const listeners = new Set<() => void>()
const NONE: readonly Draft[] = []

const askBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault()

function changed() {
  lists.clear()
  // Words that only the page holds go with it, so leaving asks first.
  if (held.size > 0) window.addEventListener('beforeunload', askBeforeLeaving)
  else window.removeEventListener('beforeunload', askBeforeLeaving)
  for (const listener of listeners) listener()
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** The drafts of one board, oldest first. */
export function readDrafts(scope: string): Draft[] {
  const found = new Map<string, string>()
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (key?.startsWith(scope)) found.set(key, window.localStorage.getItem(key) ?? '')
    }
  } catch {
    // Storage that is blocked holds no drafts.
  }
  for (const [key, raw] of held) if (key.startsWith(scope)) found.set(key, raw)
  return [...found]
    .flatMap(([key, raw]) => {
      const read = draftValue.safeParse(parse(raw))
      return read.success ? [{ ...read.data, key: key.slice(scope.length) }] : []
    })
    .sort((a, b) => a.at - b.at)
}

/** The same list until the drafts change, as a store that is read on every render must give. */
export function cachedDrafts(scope: string): readonly Draft[] {
  if (!scope) return NONE
  const known = lists.get(scope)
  if (known) return known
  const list = readDrafts(scope)
  lists.set(scope, list)
  return list
}

export function writeDraft(scope: string, { key, ...value }: Draft): void {
  const raw = JSON.stringify(value)
  try {
    window.localStorage.setItem(scope + key, raw)
    held.delete(scope + key)
  } catch {
    held.set(scope + key, raw)
  }
  changed()
}

export function dropDraft(scope: string, key: string): void {
  held.delete(scope + key)
  try {
    window.localStorage.removeItem(scope + key)
  } catch {
    // Nothing was stored.
  }
  changed()
}

/** For a board that is deleted: its drafts go with it. */
export function dropDrafts(scope: string): void {
  for (const draft of readDrafts(scope)) dropDraft(scope, draft.key)
}

export function subscribeDrafts(listener: () => void) {
  if (listeners.size === 0) {
    lists.clear()
    window.addEventListener('storage', changed)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', changed)
  }
}
