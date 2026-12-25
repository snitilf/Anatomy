import { isNewDraft, type Draft } from '../app/drafts'
import type { Layer } from '../layer/model'
import type { NoteSections } from '../feedback/sections'

/**
 * The words that are not saved and have no field on the page of the notes. A saved note that is not settled is on it with its
 * field open, so its new words show there (`openEdits`).
 */
export function draftsOf(drafts: readonly Draft[], layer: Layer, sections: Pick<NoteSections, 'kept'>): Draft[] {
  const kept = new Set(sections.kept.map((e) => e.item.id))
  return drafts.filter((d) => isNewDraft(d, layer) || d.edit?.item === 'mark' || (d.edit !== undefined && kept.has(d.edit.id)))
}

/** The other words that are not saved: the notes on the page whose field is open with changed words, and the group each is in. */
export function openEdits(drafts: readonly Draft[], layer: Layer, sections: NoteSections): { id: string; group: string }[] {
  const listed = new Set(draftsOf(drafts, layer, sections))
  const changed = new Set(drafts.filter((d) => !listed.has(d)).map((d) => d.edit?.id))
  const groups = { answers: sections.answers, check: sections.check.map((item) => ({ item })), unsent: sections.unsent, sent: sections.waiting }
  return Object.entries(groups).flatMap(([group, list]) => list.flatMap(({ item }) => (changed.has(item.id) ? [{ id: item.id, group }] : [])))
}
