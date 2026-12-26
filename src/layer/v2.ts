import { z } from 'zod'
import { LIMITS as BOARD_LIMITS } from '../board/limits'
import { LAYER_LIMITS } from './model'
import { answer, boardId, fileMark, fileNote, layerSchema, response } from './schema'

/**
 * The user layer, version 2, which also held rectangles, arrows, texts, sticky notes, links the user drew, parts the user
 * added, and connection ends the user moved. It is only read: `upgradeV2.ts` makes the current layer of it.
 */

const coordinate = z.number().finite().min(-LAYER_LIMITS.coordinate).max(LAYER_LIMITS.coordinate)
const extent = z.number().finite().min(0).max(LAYER_LIMITS.extent)
const box = { x: coordinate, y: coordinate, width: extent, height: extent }
const isoDate = z.iso.datetime()
const text = (max: number) => z.string().trim().min(1, 'must not be empty').max(max)
const id = (prefix: 'link' | 'mark' | 'part' | 'edit') =>
  z.string().regex(new RegExp(`^${prefix}-[a-z0-9]{6,32}$`), `must look like "${prefix}-" followed by 6 to 32 lowercase letters or digits`)

export const link = z.strictObject({
  id: id('link'),
  from: boardId,
  to: boardId,
  label: z.string().trim().max(60),
  createdAt: isoDate,
})

const markEnd = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('part'), id: boardId }),
  z.strictObject({ type: z.literal('relationship'), id: boardId, t: z.number().min(0).max(1).optional() }),
  z.strictObject({ type: z.literal('point'), x: coordinate, y: coordinate }),
])

const markBase = { id: id('mark'), createdAt: isoDate, note: text(LAYER_LIMITS.noteText).optional() }

const oldMark = z.discriminatedUnion('kind', [
  ...fileMark.options,
  z.strictObject({ ...markBase, kind: z.literal('rect'), ...box }),
  z.strictObject({ ...markBase, kind: z.literal('arrow'), from: markEnd, to: markEnd }),
  z.strictObject({ ...markBase, kind: z.literal('text'), ...box, text: text(2000) }),
  z.strictObject({ ...markBase, kind: z.literal('sticky'), ...box, text: z.string().trim().max(2000) }),
])

export const proposal = z.strictObject({
  id: id('part'),
  label: text(BOARD_LIMITS.label),
  summary: z.string().trim().max(BOARD_LIMITS.summary),
  ...box,
  createdAt: isoDate,
})

/** Moved one or both ends of a connection the agent drew. */
const reconnect = z
  .strictObject({
    id: id('edit'),
    relationshipId: boardId,
    from: boardId.optional(),
    to: boardId.optional(),
    createdAt: isoDate,
  })
  .refine((r) => r.from !== undefined || r.to !== undefined, { message: 'must change at least one end' })

const archived = <T extends string, S extends z.ZodType>(type: T, item: S) => z.strictObject({ type: z.literal(type), item, response, archivedAt: isoDate })

// Version 2 has no `groupNotes`: a box had no note then.
const { groupNotes: _later, ...shared } = layerSchema.shape

export const layerV2 = z.strictObject({
  ...shared,
  schemaVersion: z.literal(2),
  links: z.array(link).max(200),
  marks: z.array(oldMark).max(LAYER_LIMITS.marks),
  proposals: z.array(proposal).max(60),
  reconnects: z.array(reconnect).max(200),
  archive: z
    .array(
      z.discriminatedUnion('type', [
        archived('note', fileNote),
        archived('link', link),
        archived('mark', oldMark),
        archived('proposal', proposal),
        archived('reconnect', reconnect),
      ]),
    )
    .max(LAYER_LIMITS.archive),
  answers: z.array(answer).max(LAYER_LIMITS.answers).default([]),
})

export type LayerV2 = z.infer<typeof layerV2>
export type OldProposal = z.infer<typeof proposal>
export type OldReconnect = z.infer<typeof reconnect>
export type OldMark = z.infer<typeof oldMark>
export type OldArrowEnd = z.infer<typeof markEnd>
export type OldEntry = LayerV2['archive'][number]
/** Any one of the user's items of a version 2 layer. */
export type OldItem = { [K in OldEntry['type']]: { type: K; item: Extract<OldEntry, { type: K }>['item'] } }[OldEntry['type']]
