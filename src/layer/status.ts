import type { Board } from '../board/schema'
import { fingerprintTarget, fingerprintItem } from './fingerprint'
import type { Layer, Note, NoteStatus, UserItem } from './model'

export function noteStatus(board: Board, note: Note): NoteStatus {
  const current = fingerprintTarget(board, note.target)
  if (current === undefined) return 'needs-relinking'
  return current === note.targetFingerprint ? 'current' : 'possibly-outdated'
}

export interface LayerSummary {
  outdated: Note[]
  needsRelinking: Note[]
}

export function summarizeLayer(board: Board, layer: Pick<Layer, 'notes'>): LayerSummary {
  const outdated: Note[] = []
  const needsRelinking: Note[] = []
  for (const note of layer.notes) {
    const status = noteStatus(board, note)
    if (status === 'possibly-outdated') outdated.push(note)
    else if (status === 'needs-relinking') needsRelinking.push(note)
  }
  return { outdated, needsRelinking }
}

/** True when the item went to the agent and has not changed since. */
export function wasSent(layer: Pick<Layer, 'sent'>, item: UserItem['item']): boolean {
  const entry = layer.sent?.items.find((s) => s.id === item.id)
  return entry !== undefined && entry.fingerprint === fingerprintItem(item)
}
