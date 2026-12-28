// Before Zod: the setting that keeps its parser compilation off must run first, wherever the bundler puts this file.
import '../board/jitless.ts'
import { z } from 'zod'
import { ID_PATTERN, LIMITS as BOARD_LIMITS } from '../board/limits'
import { checkBoard } from '../board/validate'
import { LAYER_FORMAT, LAYER_LIMITS, LAYER_VERSION, type IdPrefix } from './model'

/** The schemas of the user layer. The types of `model.ts` are inferred from them, so the two cannot drift apart. */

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
export const stepTarget = z.strictObject({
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

const fingerprint = z.string().min(1).max(64)

/**
 * What a note is on, as the file holds it. An older Anatomy refuses the whole file for a target that it does not know. So
 * nothing is added here: a note on a box is a note on the board, and `groupNotes` says the rest.
 */
const fileTarget = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('board') }),
  z.strictObject({ type: z.literal('component'), id: boardId }),
  z.strictObject({ type: z.literal('relationship'), id: boardId }),
  stepTarget,
])

/** What a note is on, as the page holds it. `board` is the fingerprint of the board when the note was written or last confirmed. */
export const target = z.discriminatedUnion('type', [...fileTarget.options, z.strictObject({ type: z.literal('group'), id: boardId, board: fingerprint })])

/**
 * A note keeps the ID of what it was made from, when an earlier version of Anatomy stored it as a text, a sticky note, a link,
 * a new part, or a moved connection. So what was sent to the agent and what it answered still names it.
 */
const noteId = z.string().regex(/^(?:note|mark|link|part|edit)-[a-z0-9]{6,32}$/, 'must look like "note-" followed by 6 to 32 lowercase letters or digits')

export const fileNote = z.strictObject({
  id: noteId,
  kind: z.enum(['note', 'question']),
  text: text(LAYER_LIMITS.noteText),
  target: fileTarget,
  /** Fingerprint of the target when the note was written or last confirmed. */
  targetFingerprint: fingerprint,
  createdAt: isoDate,
  updatedAt: isoDate,
})

/** A note, as the page holds it. */
export const note = fileNote.extend({ target })

const markBase = {
  id: ownId('mark'),
  createdAt: isoDate,
  /** What the user wants to say with the mark. */
  note: text(LAYER_LIMITS.noteText).optional(),
}

/**
 * Something drawn, in board coordinates, as the file holds it. An older Anatomy refuses the whole file, and every note in it, for
 * a kind or a field of a mark that it does not know. So nothing is added here: an arrow is a line of the pen, and `arrows` says the rest.
 */
export const fileMark = z.discriminatedUnion('kind', [
  z.strictObject({ ...markBase, kind: z.literal('stroke'), points: z.array(point).min(1).max(LAYER_LIMITS.strokePoints) }),
  z.strictObject({ ...markBase, kind: z.literal('ellipse'), ...box }),
])

const share = z.number().min(0).max(1)

/** What the end of an arrow sticks to: a part or a group, and the place in its box that the user pointed at, as shares of its size. */
const hold = z.strictObject({ type: z.enum(['component', 'group']), id: boardId, at: z.strictObject({ x: share, y: share }) })

const arrowEnd = z.strictObject({ x: coordinate, y: coordinate, on: hold.optional() })

/** Something drawn, as the page holds it. `from` is the tail of an arrow, and `to` its head. */
export const mark = z.discriminatedUnion('kind', [...fileMark.options, z.strictObject({ ...markBase, kind: z.literal('arrow'), from: arrowEnd, to: arrowEnd })])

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
const fileEntry = z.discriminatedUnion('type', [archived('note', fileNote), archived('mark', fileMark)])

/** The agent's latest answer to one of the user's items: one on the map, or a drawing that left the map with it. */
export const answer = z.strictObject({ id: z.string().max(64), response })

/** Answers the user kept: the item stays on the map with its answer, and the answer no longer waits for a decision. */
export const keptIds = z.array(z.string().max(64)).max(LAYER_LIMITS.answers).default([])

/** What the last sends to the agent contained, so the next send holds only what is new or changed. */
export const sent = z.strictObject({
  feedbackId: ownId('feedback'),
  baseRevision: z.number().int().min(1),
  at: isoDate,
  /** Every item sent so far, with its fingerprint at the time. */
  items: z.array(z.strictObject({ id: z.string().max(64), fingerprint })).max(LAYER_LIMITS.sentItems),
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
  notes: z.array(fileNote).max(LAYER_LIMITS.notes),
  marks: z.array(fileMark).max(LAYER_LIMITS.marks),
  /**
   * What the ends of each arrow stick to, by the ID of the line in `marks` or in the archive that draws it. An older Anatomy leaves
   * this field out and keeps the line. `stored.ts` puts the two together.
   */
  arrows: z.record(ownId('mark'), z.strictObject({ from: hold.optional(), to: hold.optional() })).optional(),
  /**
   * The box that a note is about, and its fingerprint, by the ID of the note in `notes` or in the archive, which holds it as a
   * note on the board. An older Anatomy leaves this field out and keeps the words. `stored.ts` puts the two together.
   */
  groupNotes: z.record(noteId, z.strictObject({ id: boardId, fingerprint })).optional(),
  archive: z.array(fileEntry).max(LAYER_LIMITS.archive),
  /**
   * Answers the agent gave to items on the map, and to drawings that left it with an answer of the open revision. Layers
   * written before answers were kept have none.
   */
  answers: z.array(answer).max(LAYER_LIMITS.answers).default([]),
  /** The answers the user kept, by item ID. The answer stays next to its item and leaves New answers. */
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
