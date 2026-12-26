import { z } from 'zod'
import type { Board } from '../board/schema'
import { formatPath, type BoardProblem } from '../board/validate'
import { v1Placement } from './v1Layout'
import { LAYER_FORMAT, LAYER_LIMITS, type Layer, type StoredLayer } from './model'
import { boardId, fileNote, layerSchema } from './schema'
import { layerOf } from './stored'
import { upgradeV2, type Upgrade } from './upgradeV2'
import { layerV2, link, type LayerV2 } from './v2'

/**
 * The human overlay, version 1. It is only read, and upgraded on read.
 * Version 1 saved the position of every card when a board opened, whether or not the user moved it.
 */
const overlayV1 = z.strictObject({
  format: z.literal('anatomy-overlay'),
  schemaVersion: z.literal(1),
  boardId,
  positions: layerSchema.shape.positions,
  notes: z.array(fileNote).max(500),
  manualLinks: z.array(link).max(200),
})
type OverlayV1 = z.infer<typeof overlayV1>

export { provideConnectionLines, type Upgrade } from './upgradeV2'

/**
 * `dropped` names the top-level fields another version wrote, which this version left out. `upgraded` says that the text was
 * of an older version, and what became of what it held.
 */
export type LayerResult = { ok: true; layer: Layer; dropped?: string[]; upgraded?: Upgrade } | { ok: false; errors: BoardProblem[] }

/**
 * What the page says once about an upgraded layer, or nothing when every item stayed as it was. `kept` says where the old
 * one is.
 */
export function upgradeNotice({ notes, drawings, left }: Upgrade, kept: string): string | undefined {
  if (notes + drawings + left === 0) return undefined
  const said: string[] = []
  if (notes > 0) said.push(notes === 1 ? '1 item is now a note.' : `${notes} items are now notes.`)
  if (drawings > 0) said.push(drawings === 1 ? '1 shape is now a drawing.' : `${drawings} shapes are now drawings.`)
  if (left > 0) said.push(`${left} did not all fit in ${LAYER_LIMITS.notes} notes.`)
  return [...said, kept].join(' ')
}

function problems(error: z.ZodError): BoardProblem[] {
  return error.issues.map((i) => ({ path: formatPath(i.path), message: i.message }))
}

/**
 * Keeps only the positions a user chose. A stored position that equals where the layout puts the card on its own is
 * a frozen default from version 1, so it is dropped and the card follows the layout again. Without the board nothing
 * can be told apart, so every position is kept.
 */
function movedOnly(positions: OverlayV1['positions'], board: Board | undefined): Layer['positions'] {
  if (!board) return positions
  const auto = v1Placement(board)
  const out: Layer['positions'] = {}
  for (const [id, p] of Object.entries(positions)) {
    const a = auto[id]
    if (!a || a.x !== p.x || a.y !== p.y) out[id] = p
  }
  return out
}

function fromV1(v1: OverlayV1, board: Board | undefined): LayerV2 {
  return {
    format: LAYER_FORMAT,
    schemaVersion: 2,
    boardId: v1.boardId,
    positions: movedOnly(v1.positions, board),
    sizes: {},
    notes: v1.notes,
    links: v1.manualLinks,
    marks: [],
    proposals: [],
    reconnects: [],
    archive: [],
    answers: [],
    kept: [],
  }
}

/** Reads a layer of this format with one schema, and names the fields that the schema does not have. */
function known<T>(schema: z.ZodType<T>, shape: object, data: object): { parsed: z.ZodSafeParseResult<T>; dropped: string[] } {
  const entries = Object.entries(data)
  return {
    parsed: schema.safeParse(Object.fromEntries(entries.filter(([key]) => Object.hasOwn(shape, key)))),
    dropped: entries.map(([key]) => key).filter((key) => !Object.hasOwn(shape, key)),
  }
}

/**
 * Reads a stored or opened layer: the current version, version 2, or a version 1 overlay. Pass the board the layer belongs to,
 * so an older one is upgraded with the cards where the map had them. Stored data is untrusted, so everything is checked here.
 */
export function readLayer(data: unknown, board?: Board): LayerResult {
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  const { format } = record
  if (format === LAYER_FORMAT) {
    const old = record.schemaVersion === 2
    const { parsed, dropped } = old ? known(layerV2, layerV2.shape, record) : known<StoredLayer>(layerSchema, layerSchema.shape, record)
    if (!parsed.success) return { ok: false, errors: problems(parsed.error) }
    const read = old ? upgradeV2(parsed.data as LayerV2, board) : { layer: layerOf(parsed.data as StoredLayer, board) }
    return { ok: true, ...read, ...(dropped.length > 0 ? { dropped } : {}) }
  }
  const old = overlayV1.safeParse(data)
  if (old.success) return { ok: true, ...upgradeV2(fromV1(old.data, board), board) }
  if (format === 'anatomy-overlay') return { ok: false, errors: problems(old.error) }
  return { ok: false, errors: [{ path: 'format', message: `This is not an Anatomy layer. Expected "format": "${LAYER_FORMAT}".` }] }
}
