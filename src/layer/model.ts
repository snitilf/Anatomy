import type { z } from 'zod'
import { LIMITS as BOARD_LIMITS } from '../board/limits'
import type { archiveEntry, fileNote, layerSchema, mark, note, response, sent, stepTarget, target } from './schema'

/**
 * The user layer, version 3: everything the user adds on top of a board.
 * It is stored apart from the board (in `.anatomy/layer.json` or in the browser) and never changes the board.
 * This module holds no schema, so the first script can use it. The types below are inferred from the schemas in `schema.ts`.
 */

export const LAYER_FORMAT = 'anatomy-layer'
export const LAYER_VERSION = 3

export const LAYER_LIMITS = {
  notes: 500,
  positions: 500,
  sizes: 500,
  placed: 500,
  marks: 500,
  strokePoints: 2000,
  archive: 1000,
  answers: 1000,
  sentItems: 3000,
  noteText: 2000,
  responseText: BOARD_LIMITS.shortText,
  changed: 60,
  coordinate: BOARD_LIMITS.coordinate,
  extent: BOARD_LIMITS.coordinate * 2,
} as const

/** The kinds of things a user makes. Each has its own ID prefix. */
export type IdPrefix = 'note' | 'mark' | 'feedback'

/** The layer as a file or this browser holds it (`stored.ts`). */
export type StoredLayer = z.infer<typeof layerSchema>
/** The layer as the page holds it: an arrow is one mark, and a note on a box says so itself. */
export type Layer = Omit<StoredLayer, 'notes' | 'marks' | 'arrows' | 'groupNotes' | 'archive'> & { notes: Note[]; marks: Mark[]; archive: ArchiveEntry[] }
export type Target = z.infer<typeof target>
export type StepTarget = z.infer<typeof stepTarget>
export type Note = z.infer<typeof note>
export type FileNote = z.infer<typeof fileNote>
export type Mark = z.infer<typeof mark>
export type Arrow = Extract<Mark, { kind: 'arrow' }>
export type ArrowEnd = Arrow['from']
/** What an end of an arrow sticks to. */
export type Hold = NonNullable<ArrowEnd['on']>
export type Response = z.infer<typeof response>
export type ArchiveEntry = z.infer<typeof archiveEntry>
export type Sent = z.infer<typeof sent>
export type NoteStatus = 'current' | 'possibly-outdated' | 'needs-relinking'

/** The user's own items, by kind. Positions and sizes are layout, not items. */
export type UserItemType = ArchiveEntry['type']
export type UserItem = { [K in UserItemType]: { type: K; item: Extract<ArchiveEntry, { type: K }>['item'] } }[UserItemType]

export function emptyLayer(boardId: string): Layer {
  return {
    format: LAYER_FORMAT,
    schemaVersion: LAYER_VERSION,
    boardId,
    positions: {},
    sizes: {},
    notes: [],
    marks: [],
    archive: [],
    answers: [],
    kept: [],
  }
}

/** Every item in the layer, in a fixed order. */
export function userItemsOf(layer: Layer): UserItem[] {
  return [...layer.notes.map((item) => ({ type: 'note' as const, item })), ...layer.marks.map((item) => ({ type: 'mark' as const, item }))]
}

/** True when the user has made anything at all in this layer. */
export function hasUserWork(layer: Layer): boolean {
  return userItemsOf(layer).length > 0 || Object.keys(layer.positions).length > 0 || Object.keys(layer.sizes).length > 0 || layer.archive.length > 0
}
