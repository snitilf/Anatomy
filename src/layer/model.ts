import { z } from 'zod'
import { LIMITS as BOARD_LIMITS } from '../board/schema'
import { checkBoard } from '../board/validate'

/**
 * The user layer, version 3: everything the user adds on top of a board.
 * It is stored apart from the board (in `.anatomy/layer.json` or in the browser) and never changes the board.
 * The types below are inferred from these schemas, so the two cannot drift apart.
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
const ID_PREFIX = {
  note: 'note',
  mark: 'mark',
  feedback: 'feedback',
} as const
export type IdPrefix = (typeof ID_PREFIX)[keyof typeof ID_PREFIX]

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const boardId = z.string().regex(ID_PATTERN, 'must use lowercase letters, digits, and single hyphens').max(BOARD_LIMITS.id)
const ownId = (prefix: IdPrefix) =>
  z.string().regex(new RegExp(`^${prefix}-[a-z0-9]{6,32}$`), `must look like "${prefix}-" followed by 6 to 32 lowercase letters or digits`)

const coordinate = z.number().finite().min(-LAYER_LIMITS.coordinate).max(LAYER_LIMITS.coordinate)
const extent = z.number().finite().min(0).max(LAYER_LIMITS.extent)
const point = z.strictObject({ x: coordinate, y: coordinate })
const size = z.strictObject({ width: extent, height: extent })
const box = { x: coordinate, y: coordinate, width: extent, height: extent }
const rect = z.strictObject(box)
const isoDate = z.iso.datetime()
const text = (max: number) => z.string().trim().min(1, 'must not be empty').max(max)

/**
 * A record keyed by component ID. Keys are checked as raw own keys first, so a key such as "__proto__" is rejected
 * instead of being skipped or copied into the result.
 */
function byComponent<T extends z.ZodType>(value: T, max: number) {
  return z
    .custom<Record<string, unknown>>((v) => typeof v === 'object' && v !== null && !Array.isArray(v), 'must be an object keyed by component ID')
    .superRefine((v, ctx) => {
      const bad = Object.keys(v).find((k) => !ID_PATTERN.test(k) || k.length > BOARD_LIMITS.id)
      if (bad !== undefined) {
        const shown = bad.length > 40 ? `${bad.slice(0, 40)}...` : bad
        ctx.addIssue({ code: 'custom', message: `has a key named "${shown}". Keys must be component IDs such as "rule-check".` })
      }
    })
    .pipe(z.record(boardId, value).refine((r) => Object.keys(r).length <= max, { message: `must have at most ${max} entries` }))
}

/**
 * One step of a walkthrough. A step has no ID on the board, so it is named by what it said when the note was written:
 * its caption, what it lights, and where it stood. `steps.ts` finds it again in a later revision.
 */
const stepTarget = z.strictObject({
  type: z.literal('step'),
  /** The walkthrough. */
  id: boardId,
  /** Its place in the walkthrough, counted from 0, and how many steps the walkthrough had. */
  step: z
    .number()
    .int()
    .min(0)
    .max(BOARD_LIMITS.steps - 1),
  of: z.number().int().min(1).max(BOARD_LIMITS.steps),
  caption: text(BOARD_LIMITS.shortText),
  highlight: z.array(boardId).max(BOARD_LIMITS.highlights),
})

export const target = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('board') }),
  z.strictObject({ type: z.literal('component'), id: boardId }),
  z.strictObject({ type: z.literal('relationship'), id: boardId }),
  stepTarget,
])

/**
 * A note keeps the ID of what it was made from, when an earlier version of Anatomy stored it as a text, a sticky note, a link,
 * a new part, or a moved connection. So what was sent to the agent and what it answered still names it.
 */
const noteId = z.string().regex(/^(?:note|mark|link|part|edit)-[a-z0-9]{6,32}$/, 'must look like "note-" followed by 6 to 32 lowercase letters or digits')

export const note = z.strictObject({
  id: noteId,
  kind: z.enum(['note', 'question']),
  text: text(LAYER_LIMITS.noteText),
  target,
  /** Fingerprint of the target when the note was written or last confirmed. */
  targetFingerprint: z.string().min(1).max(64),
  createdAt: isoDate,
  updatedAt: isoDate,
})

const markBase = {
  id: ownId('mark'),
  createdAt: isoDate,
  /** What the user wants to say with the mark. */
  note: text(LAYER_LIMITS.noteText).optional(),
}

/** Something drawn with the pen or the circle, in board coordinates. */
export const mark = z.discriminatedUnion('kind', [
  z.strictObject({ ...markBase, kind: z.literal('stroke'), points: z.array(point).min(1).max(LAYER_LIMITS.strokePoints) }),
  z.strictObject({ ...markBase, kind: z.literal('ellipse'), ...box }),
])

/** The agent's answer to one item, from the `responses` of a board revision. */
export const response = z.strictObject({
  /** The feedback the answer belongs to, as the board names it. */
  respondsTo: boardId,
  status: z.enum(['adopted', 'declined', 'answered']),
  text: z.string().trim().max(LAYER_LIMITS.responseText),
  changed: z.array(boardId).max(LAYER_LIMITS.changed),
})

const archived = <T extends string, S extends z.ZodType>(type: T, item: S) => z.strictObject({ type: z.literal(type), item, response, archivedAt: isoDate })

/** An item the agent resolved. It leaves the map but is kept, so it can be restored. */
export const archiveEntry = z.discriminatedUnion('type', [archived('note', note), archived('mark', mark)])

/** The agent's latest answer to one of the user's items that is still on the map. */
export const answer = z.strictObject({ id: z.string().max(64), response })

/** Answers the user kept: the item stays on the map with its answer, and the answer no longer waits for a decision. */
export const keptIds = z.array(z.string().max(64)).max(LAYER_LIMITS.answers).default([])

/** What the last sends to the agent contained, so the next send holds only what is new or changed. */
export const sent = z.strictObject({
  feedbackId: ownId('feedback'),
  baseRevision: z.number().int().min(1),
  at: isoDate,
  /** Every item sent so far, with its fingerprint at the time. */
  items: z.array(z.strictObject({ id: z.string().max(64), fingerprint: z.string().min(1).max(64) })).max(LAYER_LIMITS.sentItems),
})

/**
 * The layer itself is read tolerantly: a field this version does not know, written by a later one, is left out instead of
 * failing the read, so the user's work still opens. Every field it knows is checked as strictly as before.
 */
// oxlint-disable-next-line no-restricted-properties -- the one tolerant schema: a field from a later version must not lose the user's work
export const layerSchema = z.object({
  format: z.literal(LAYER_FORMAT),
  schemaVersion: z.literal(LAYER_VERSION),
  boardId,
  /** Only the cards the user moved. Every other card follows the layout. */
  positions: byComponent(point, LAYER_LIMITS.positions),
  /** Only the cards the user resized. */
  sizes: byComponent(size, LAYER_LIMITS.sizes),
  /**
   * Where every card was drawn the last time the map had to hold still: when a new revision opened, when the layout was
   * tidied, or when the first mark went on the map. Cards keep these places, so the map does not reshuffle under the user's
   * work. A part a revision removed keeps its place here until the next revision, for its ghost. Missing until then.
   */
  placed: byComponent(rect, LAYER_LIMITS.placed).optional(),
  notes: z.array(note).max(LAYER_LIMITS.notes),
  marks: z.array(mark).max(LAYER_LIMITS.marks),
  archive: z.array(archiveEntry).max(LAYER_LIMITS.archive),
  /** Answers the agent gave to items still on the map. Layers written before answers were kept have none. */
  answers: z.array(answer).max(LAYER_LIMITS.answers).default([]),
  /** The answers the user kept, by item ID. The answer stays next to its item and stops waiting in the Review tab. */
  kept: keptIds,
  sent: sent.optional(),
  /**
   * The board as the reader last had it in front of them: the board itself when the changes are marked seen or a board opens
   * with none, or the revision before the ones still to review. A board that opens over it is measured from it, so a reload
   * or a restart keeps the changes marked. It must pass the checks of a board file, or it is left out and the next open starts
   * a new one. It is tied to the board format, so a new `schemaVersion` of the board needs an upgrade of this field too.
   */
  reviewed: z
    .unknown()
    .transform((v) => {
      if (v === undefined) return undefined
      const checked = checkBoard(v)
      return checked.ok ? checked.board : undefined
    })
    .optional(),
  /** The `layoutStamp` of the board that `placed` and `positions` were made for. A board with another stamp has not been placed yet. */
  laidOut: z.string().max(64).optional(),
})

export type Layer = z.infer<typeof layerSchema>
export type Target = z.infer<typeof target>
export type StepTarget = z.infer<typeof stepTarget>
export type Note = z.infer<typeof note>
export type Mark = z.infer<typeof mark>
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

/** The layer as it is written to `.anatomy/layer.json`. */
export function serializeLayer(layer: Layer): string {
  return `${JSON.stringify(layer, null, 2)}\n`
}
