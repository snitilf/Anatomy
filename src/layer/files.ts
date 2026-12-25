import type { Board } from '../board/schema'
import type { Layer, StoredLayer } from './model'
import { storedLayer } from './stored'
import { diffBoards } from './diff'

/** A board and the user's layer in one file, for the user to keep outside this browser. */
export interface ExportFile {
  format: 'anatomy-export'
  schemaVersion: 2
  exportedAt: string
  board: Board
  layer: StoredLayer
}

export function makeExport(board: Board, open: Layer, now: Date): ExportFile {
  const layer = storedLayer(open)
  // The copy of the seen board goes along only while changes wait to be seen. Otherwise a file would hold the board twice.
  const { reviewed, ...rest } = layer
  const d = reviewed && diffBoards(reviewed, board)
  const waiting = d && (d.boardChanged || [d.added, d.removed, d.changed].some((c) => c.components.length + c.relationships.length > 0))
  if (!waiting) return { format: 'anatomy-export', schemaVersion: 2, exportedAt: now.toISOString(), board, layer: rest }
  return { format: 'anatomy-export', schemaVersion: 2, exportedAt: now.toISOString(), board, layer }
}

export function serializeExport(file: ExportFile): string {
  return `${JSON.stringify(file, null, 2)}\n`
}
