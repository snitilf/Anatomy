import type { Board } from '../board/schema'
import { computeGeometry, type Geometry } from '../canvas/mapGeometry'
import { placeCards } from '../layout/cards'
import { center, contains, inflate, pointAlong, type Point, type Rect } from '../layout/geometry'
import { fingerprintItem } from '../layer/fingerprint'
import { userItemsOf, type Arrow, type ArrowEnd, type UserItem, type Layer, type Mark, type Note, type Sent, type StepTarget } from '../layer/model'
import { noteStatus } from '../layer/status'
import { currentTargetOf, findStep } from '../layer/steps'
import { focusParts } from '../board/focusParts'
import type { Scene as MapScene } from '../whiteboard/geometry'
import { lineWithin } from '../whiteboard/nearLine'
import type { ConnectionRef, EndRef, Feedback, GroupRef, FeedbackItem, MissingRef, PartRef, Ref, SkipReason, Snapshot, StepRef } from './types'

export interface FeedbackDraft {
  feedback: Feedback
  /** Items that say nothing the agent could use, such as a drawing with no note that touches nothing. */
  skipped: { id: string; reason: SkipReason }[]
  /** Items that are new or changed since the last send. */
  fresh: string[]
  /** Items sent before that have no answer yet. They go again, so a second send never drops them. */
  again: string[]
  /** What to store in the layer once the feedback has been handed over. */
  sent: Sent
}

/** How close, in board units, a line must come to a part or a connection to touch it. */
const REACH = 8
/** Outlines are checked at points this far apart. */
const SAMPLE = 6

interface Scene {
  /** Every part with its rectangle. Needs the cards placed, never the lines solved. */
  readonly parts: { ref: PartRef; rect: Rect }[]
  /** Each connection as it is drawn: routed around the cards. Solves the lines the first time it is read. */
  readonly connections: { ref: ConnectionRef; line: readonly Point[] }[]
  /** Needs the board and the layer only. */
  part: (id: string) => PartRef | MissingRef
  group: (id: string) => GroupRef | MissingRef
  /** The connection if the map draws it. It does not solve the lines for a board whose connections are all routed. */
  connection: (id: string) => ConnectionRef | undefined
  /** What the drawings read against this map say. Without a map there is none, because nothing would hold it. */
  readonly told?: Told | undefined
}

type Told = WeakMap<Mark, DrawnItem | SkipReason>

/**
 * What each drawing says, so that a change describes only the drawing that changed. It holds for the same map, the same board
 * and the same drawing: a card that moves makes a new map, a revision a new board, and an edit a new drawing. It goes with its map.
 */
const toldOn = new WeakMap<MapScene, { board: Board; told: Told }>()

function toldFor(map: MapScene, board: Board): Told {
  const held = toldOn.get(map)
  if (held?.board === board) return held.told
  const told: Told = new WeakMap()
  toldOn.set(map, { board, told })
  return told
}

/** The line of each connection by the connection's ID. */
function linesIn(board: Board, geometry: Geometry): Map<string, readonly Point[]> {
  const lines = new Map<string, readonly Point[]>()
  for (const r of board.relationships) {
    const shape = geometry.edges.get(r.id)
    if (shape) lines.set(r.id, shape.points)
  }
  return lines
}

/** The lines the map would draw for these cards. */
export const connectionLines = (board: Board, rects: Readonly<Record<string, Rect>>) => linesIn(board, computeGeometry(board, rects))

/** The map as a fresh build draws it, for callers that have no map open, such as tests: the cards, the solved lines, and the scene that marks are read against. */
export function solveMap(board: Board, layer: Layer): { scene: MapScene; geometry: Geometry } {
  const rects = placeCards(board, layer)
  const geometry = computeGeometry(board, rects)
  return { scene: { rects, lines: linesIn(board, geometry) }, geometry }
}

/**
 * The last map solved for a board and a layer. The notes and the Overview each ask for the same map
 * when no map is open, so they share one solve. It is kept for the same board object and the same layer object: an edit
 * makes a new layer and a revision makes a new board. The map holds the cards and the routed lines, and neither reads the
 * width of a text, so a font that finishes loading cannot make it stale (`solveOnce.test.ts` proves it).
 */
let solved: { board: Board; layer: Layer; scene: MapScene } | undefined

export function mapSceneOf(board: Board, layer: Layer): MapScene {
  if (solved && solved.board === board && solved.layer === layer) return solved.scene
  const { scene } = solveMap(board, layer)
  solved = { board, layer, scene }
  return scene
}

/**
 * The board as the user saw it: every part with its rectangle, and every connection along its drawn line. With the map's
 * scene, it reads that. Without one, the rectangles come from placing the cards and the lines from `mapSceneOf`, and the
 * lines are solved only when a mark or a note asks for one.
 */
function sceneOf(board: Board, layer: Layer, map?: MapScene): Scene {
  let rects = map?.rects
  let lines = map?.lines
  const rectsOf = () => (rects ??= placeCards(board, layer))
  const linesOf = () => (lines ??= mapSceneOf(board, layer).lines)

  const componentRef = (c: Board['components'][number]): PartRef => ({ type: 'component', id: c.id, label: c.label })
  const relationshipRef = (r: Board['relationships'][number]): ConnectionRef => ({ type: 'relationship', id: r.id, label: r.label, from: r.from, to: r.to })
  const components = new Map(board.components.map((c): [string, PartRef] => [c.id, componentRef(c)]))
  // A map that was passed can lack a card. The cards the map places always have a rectangle.
  const placed = (id: string) => (map ? map.rects[id] !== undefined : true)

  let parts: Scene['parts'] | undefined
  let connections: Scene['connections'] | undefined
  const scene: Scene = {
    get parts() {
      if (!parts) {
        const found: Scene['parts'] = []
        const all = rectsOf()
        for (const c of board.components) {
          const rect = all[c.id]
          const ref = components.get(c.id)
          if (rect && ref) found.push({ ref, rect })
        }
        parts = found
      }
      return parts
    },
    get connections() {
      if (!connections) {
        const found: Scene['connections'] = []
        const drawn = linesOf()
        for (const r of board.relationships) {
          const line = drawn.get(r.id)
          if (line && line.length > 0) found.push({ ref: relationshipRef(r), line })
        }
        connections = found
      }
      return connections
    },
    part: (id) => (placed(id) ? components.get(id) : undefined) ?? { type: 'missing', id },
    group: (id) => {
      const g = board.groups.find((x) => x.id === id)
      return g ? { type: 'group', id, label: g.label } : { type: 'missing', id }
    },
    connection: (id) => {
      const r = board.relationships.find((x) => x.id === id)
      // The router draws a line for every connection between two different parts of the board.
      if (r && !map && r.from !== r.to && components.has(r.from) && components.has(r.to)) return relationshipRef(r)
      return scene.connections.find((c) => c.ref.id === id)?.ref
    },
    told: map && toldFor(map, board),
  }
  return scene
}

const nearLine = (line: readonly Point[], p: Point) => lineWithin(line, p, REACH)

/** Points along a path, no more than SAMPLE apart, so a long straight run still meets the parts it crosses. */
function sampled(path: readonly Point[], closed: boolean): Point[] {
  const out: Point[] = []
  const corners = closed && path.length > 1 ? [...path, path[0] as Point] : path
  corners.forEach((p, i) => {
    const q = corners[i + 1]
    out.push(p)
    if (!q) return
    const steps = Math.floor(Math.hypot(q.x - p.x, q.y - p.y) / SAMPLE)
    for (let s = 1; s < steps; s++) out.push({ x: p.x + ((q.x - p.x) * s) / steps, y: p.y + ((q.y - p.y) * s) / steps })
  })
  return out
}

function insidePolygon(p: Point, polygon: readonly Point[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Point
    const b = polygon[j] as Point
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** The outline of a mark as a path, and whether it closes on itself. */
function outlineOf(mark: Exclude<Mark, Arrow>): { path: Point[]; closed: boolean } {
  if (mark.kind === 'stroke') {
    const first = mark.points[0] as Point
    const last = mark.points[mark.points.length - 1] as Point
    const xs = mark.points.map((p) => p.x)
    const ys = mark.points.map((p) => p.y)
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    // A loop drawn by hand rarely meets its start exactly. A gap of a quarter of its size still reads as closed.
    const closed = mark.points.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) <= Math.max(30, span / 4)
    return { path: mark.points, closed }
  }
  const { x, y, width, height } = mark
  const path: Point[] = []
  for (let i = 0; i < 48; i++) {
    const t = (i / 48) * Math.PI * 2
    path.push({ x: x + width / 2 + (Math.cos(t) * width) / 2, y: y + height / 2 + (Math.sin(t) * height) / 2 })
  }
  return { path, closed: true }
}

/** What a drawn outline encloses (a part's middle, or a connection's middle, inside it) and what its line touches. */
function resolveOutline(scene: Scene, path: readonly Point[], closed: boolean): { encloses: Ref[]; touches: Ref[] } {
  const line = sampled(path, closed)
  const encloses: Ref[] = []
  const touches: Ref[] = []
  for (const { ref, rect } of scene.parts) {
    if (closed && insidePolygon(center(rect), path)) encloses.push(ref)
    else if (line.some((p) => contains(inflate(rect, REACH), p))) touches.push(ref)
  }
  for (const { ref, line: drawn } of scene.connections) {
    const middle = pointAlong(drawn, 0.5)
    if (closed && middle && insidePolygon(middle, path)) encloses.push(ref)
    else {
      const xs = drawn.map((p) => p.x)
      const ys = drawn.map((p) => p.y)
      const left = Math.min(...xs) - REACH
      const right = Math.max(...xs) + REACH
      const top = Math.min(...ys) - REACH
      const bottom = Math.max(...ys) + REACH
      if (line.some((p) => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom && nearLine(drawn, p))) touches.push(ref)
    }
  }
  return { encloses, touches }
}

/** What the note's target said in this revision. */
function snapshotOf(board: Board, note: Note): Snapshot | undefined {
  const target = note.target
  if (target.type === 'board') return { type: 'board', title: board.title, goal: board.goal }
  if (target.type === 'step') return findStep(board, target) === undefined ? undefined : { type: 'step', caption: target.caption }
  if (target.type === 'component') {
    const c = board.components.find((x) => x.id === target.id)
    return c ? { type: 'component', label: c.label, summary: c.summary } : undefined
  }
  if (target.type === 'group') {
    const g = board.groups.find((x) => x.id === target.id)
    return g ? { type: 'group', label: g.label, ...(g.description === undefined ? {} : { description: g.description }) } : undefined
  }
  const r = board.relationships.find((x) => x.id === target.id)
  if (!r) return undefined
  const name = (id: string) => board.components.find((c) => c.id === id)?.label ?? id
  return { type: 'relationship', label: r.label, kind: r.kind, from: name(r.from), to: name(r.to) }
}

const withNote = (note: string | undefined) => (note === undefined ? {} : { note })

type DrawnItem = Extract<FeedbackItem, { type: 'drawing' | 'shape' | 'arrow' }>

/** What the two ends of an arrow are on. One that sticks to nothing can still point at a connection. */
function endRefs(scene: Scene, { from, to }: Arrow): { from?: EndRef; to?: EndRef } {
  const refOf = ({ x, y, on }: ArrowEnd): EndRef | undefined => {
    if (on) return on.type === 'component' ? scene.part(on.id) : scene.group(on.id)
    return scene.connections.find((c) => nearLine(c.line, { x, y }))?.ref
  }
  const [tail, head] = [refOf(from), refOf(to)]
  return { ...(tail ? { from: tail } : {}), ...(head ? { to: head } : {}) }
}

/** Why an arrow with no note says nothing yet. Nothing when its ends are on two parts, groups or connections. */
function unsaid({ from, to }: { from?: EndRef; to?: EndRef }): SkipReason | undefined {
  if (!from || !to) return from ? 'no-end' : to ? 'no-start' : 'no-ends'
  if (from.type === 'missing' || to.type === 'missing') return 'end-gone'
  return from.type === to.type && from.id === to.id ? 'one-part' : undefined
}

function describeMark(scene: Scene, mark: Mark): DrawnItem | SkipReason {
  const said = scene.told?.get(mark) ?? readMark(scene, mark)
  scene.told?.set(mark, said)
  return said
}

function readMark(scene: Scene, mark: Mark): DrawnItem | SkipReason {
  if (mark.kind === 'arrow') {
    const ends = endRefs(scene, mark)
    return (mark.note === undefined ? unsaid(ends) : undefined) ?? { id: mark.id, type: 'arrow', ...withNote(mark.note), ...ends }
  }
  const { path, closed } = outlineOf(mark)
  const found = resolveOutline(scene, path, closed)
  if (mark.note === undefined && found.encloses.length + found.touches.length === 0) return 'touches-nothing'
  return mark.kind === 'stroke'
    ? { id: mark.id, type: 'drawing', ...withNote(mark.note), ...found }
    : { id: mark.id, type: 'shape', shape: mark.kind, ...withNote(mark.note), ...found }
}

/** The step a note is on, as this revision holds it. A step that is gone is named as it was written about. */
function stepRef(board: Board, target: StepTarget): StepRef {
  const step = currentTargetOf(board, target) ?? target
  const parts = focusParts(board, step.highlight).map((id): StepRef['parts'][number] => {
    const c = board.components.find((x) => x.id === id)
    return c ? { type: 'component', id, label: c.label } : { type: 'missing', id }
  })
  const walkthrough = board.scenarios.find((s) => s.id === step.id)?.title ?? step.id
  return { type: 'step', id: step.id, walkthrough, step: step.step + 1, caption: step.caption, parts }
}

function describe(scene: Scene, board: Board, entry: UserItem): FeedbackItem | SkipReason {
  switch (entry.type) {
    case 'note': {
      const n = entry.item
      const status = noteStatus(board, n)
      const target = n.target
      const about =
        target.type === 'board'
          ? { type: 'board' as const }
          : target.type === 'step'
            ? stepRef(board, target)
            : target.type === 'component'
              ? scene.part(target.id)
              : target.type === 'group'
                ? scene.group(target.id)
                : (scene.connection(target.id) ?? ({ type: 'missing', id: target.id } as const))
      const snapshot = snapshotOf(board, n)
      return { id: n.id, type: n.kind, text: n.text, about, ...(snapshot ? { snapshot } : {}), ...(status === 'current' ? {} : { status }) }
    }
    case 'mark':
      return describeMark(scene, entry.item)
  }
}

/**
 * Turns the user's layer into feedback for the agent: every item that is new or changed since the last send, and every
 * item sent before that the agent has not answered yet. Pure: the caller supplies the ID and the time, and stores `sent`
 * once the file is written. Pass the map's `scene` so marks are read against the lines the user sees.
 */
export function buildFeedback(board: Board, layer: Layer, options: { id: string; now: Date; scene?: MapScene | undefined }): FeedbackDraft {
  const scene = sceneOf(board, layer, options.scene)
  const before = new Map((layer.sent?.items ?? []).map((s) => [s.id, s.fingerprint]))
  const answered = new Set(layer.answers.map((a) => a.id))
  const live = new Set<string>()
  const items: FeedbackItem[] = []
  const skipped: FeedbackDraft['skipped'] = []
  const fresh: string[] = []
  const again: string[] = []
  const record: Sent['items'] = []

  for (const entry of userItemsOf(layer)) {
    const id = entry.item.id
    live.add(id)
    const fingerprint = fingerprintItem(entry.item)
    const changed = before.get(id) !== fingerprint
    if (!changed && answered.has(id)) {
      record.push({ id, fingerprint })
      continue
    }
    const item = describe(scene, board, entry)
    if (typeof item === 'string') {
      // Something sent before can lose its meaning when the board changes under it. It is not new, so it is not listed.
      if (changed) skipped.push({ id, reason: item })
      else record.push({ id, fingerprint })
      continue
    }
    items.push(item)
    record.push({ id, fingerprint })
    ;(changed ? fresh : again).push(id)
  }

  const archived = new Set(layer.archive.map((e) => e.item.id))
  const withdrawn = [...before.keys()].filter((id) => !live.has(id) && !archived.has(id))
  const createdAt = options.now.toISOString()
  return {
    feedback: { format: 'anatomy-feedback', schemaVersion: 1, id: options.id, boardId: board.id, baseRevision: board.revision, createdAt, items, withdrawn },
    skipped,
    fresh,
    again,
    sent: { feedbackId: options.id, baseRevision: board.revision, at: createdAt, items: record },
  }
}

/** How many things a send would hand over that the agent has not seen: new or changed items, and deleted ones. */
export function unsentCount(draft: FeedbackDraft): number {
  return draft.fresh.length + draft.feedback.withdrawn.length
}

/**
 * What a send would hold now. The ID and the time are stand-ins: the real ones are made when the user sends. Every surface
 * that shows what a send would do reads this one draft, so the count in the bar, the notes and the Overview agree.
 */
export function previewFeedback(board: Board, layer: Layer, scene?: MapScene): FeedbackDraft {
  return buildFeedback(board, layer, { id: 'feedback-preview', now: new Date(0), scene })
}

/** What the agent will be told about one mark, or the reason the mark says nothing it could use. */
export function describeMarkFor(board: Board, layer: Layer, mark: Mark, scene?: MapScene): DrawnItem | SkipReason {
  return describeMark(sceneOf(board, layer, scene), mark)
}

/** What the two ends of an arrow are on now, whether or not a send would hold it. */
export const arrowEnds = (board: Board, layer: Layer, arrow: Arrow, scene?: MapScene) => endRefs(sceneOf(board, layer, scene), arrow)

/** The feedback file as it is written to `.anatomy/feedback.json`. */
export function serializeFeedback(feedback: Feedback): string {
  return `${JSON.stringify(feedback, null, 2)}\n`
}
