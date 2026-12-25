import { isNewDraft, type Draft } from '../app/drafts'
import type { Layer } from '../layer/model'
import type { NoteSections } from '../feedback/sections'

/**
 * The words that are not saved and have no field on the page of the notes. A saved note that is not settled is on it with its
 * field open, so its new words show there.
 */
export function draftsOf(drafts: readonly Draft[], layer: Layer, sections: Pick<NoteSections, 'kept'>): Draft[] {
  const kept = new Set(sections.kept.map((e) => e.item.id))
  return drafts.filter((d) => isNewDraft(d, layer) || d.edit?.item === 'mark' || (d.edit !== undefined && kept.has(d.edit.id)))
}
