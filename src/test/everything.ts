import type { Board } from '../board/schema'
import { buildFeedback } from '../feedback/build'
import { addNote } from '../layer/edits'
import { emptyLayer, type Layer, type Mark, type Response } from '../layer/model'

const now = new Date('2026-01-01T00:00:00.000Z')
const answer = (status: Response['status'] = 'answered', respondsTo = 'feedback-aaaaaa'): Response => ({ respondsTo, status, text: 'Because.', changed: [] })
const loose: Mark = { id: 'mark-loose0', createdAt: now.toISOString(), kind: 'ellipse', x: -90_000, y: -90_000, width: 20, height: 20 }

/** A layer with an item in every state that there is, and the revision it is read against. */
export function everything(before: Board): { board: Board; layer: Layer } {
  const part = before.components[0]!.id
  let layer = emptyLayer(before.id)
  const add = (id: string, target: Parameters<typeof addNote>[2]['target'] = { type: 'board' }) => {
    layer = addNote(layer, before, { kind: 'question', text: `About ${id}`, target }, now, id)
  }
  for (const id of ['note-pending', 'note-kept00', 'note-wait00', 'note-wait11', 'note-delete']) add(id)
  for (const id of ['note-pendpart', 'note-keptpart', 'note-waitpart']) add(id, { type: 'component', id: part })
  layer = { ...layer, sent: buildFeedback(before, layer, { id: 'feedback-aaaaaa', now }).sent }
  layer = { ...layer, notes: layer.notes.filter((n) => n.id !== 'note-delete') }
  add('note-fresh0')
  add('note-freshpart', { type: 'component', id: part })
  const archived = (id: string, status: Response['status'], respondsTo?: string) => ({
    type: 'note' as const,
    item: { ...layer.notes[0]!, id },
    response: answer(status, respondsTo),
    archivedAt: now.toISOString(),
  })
  layer = {
    ...layer,
    marks: [loose],
    answers: ['note-pending', 'note-kept00', 'note-pendpart', 'note-keptpart'].map((id) => ({ id, response: answer() })),
    kept: ['note-kept00', 'note-keptpart'],
    archive: [archived('note-dismissed', 'answered'), archived('note-adopted', 'adopted'), archived('note-adoptold', 'adopted', 'feedback-before')],
  }
  const board: Board = {
    ...before,
    revision: before.revision + 1,
    // No longer than it was, so a summary at its limit stays one that reads.
    components: before.components.map((c) => (c.id === part ? { ...c, summary: `${c.summary.slice(0, -9)} Changed.` } : c)),
    responses: { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: 'note-adopted', status: 'adopted', text: 'Because.', changed: [] }] },
  }
  return { board, layer }
}
