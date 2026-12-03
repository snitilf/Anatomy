import type { Board } from '../board/schema'
import { computeGeometry, editedId, type Geometry } from '../canvas/mapGeometry'
import { placeCards } from '../layout/cards'
import { center, contains, inflate, overlaps, type Point, type Rect } from '../layout/geometry'
import { fingerprintValue } from '../layer/fingerprint'
import { userItemsOf, type UserItem, type Layer, type Mark, type MarkEnd, type Note, type Sent } from '../layer/model'
import { noteStatus } from '../layer/status'
import type { Scene as MapScene } from '../whiteboard/geometry'
import { lineWithin, nearestOnLine, pointAlong } from '../whiteboard/nearLine'
import type { ConnectionRef, Feedback, FeedbackItem, MissingRef, PartRef, Pointed, Ref, SkipReason, Snapshot } from './types'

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
  /** Each connection as it is drawn: routed around the cards, and along the user's line when they moved an end. Solves the lines the first time it is read. */
  readonly connections: { ref: ConnectionRef; line: readonly Point[] }[]
  /** Needs the board and the layer only. */
  part: (id: string) => PartRef | MissingRef
  /** The connection if the map draws it. It does not solve the lines for a board whose connections are all routed. */
  connection: (id: string) => ConnectionRef | undefined
}

/** The cards as the map places them: the board's parts, and the user's new parts where the user put them. */
function cardRects(board: Board, layer: Layer): Record<string, Rect> {
  const rects: Record<string, Rect> = placeCards(board, layer)
  for (const p of layer.proposals) rects[p.id] = { x: p.x, y: p.y, width: p.width, height: p.height }
  return rects
}

/** The map as a fresh build draws it, for callers that have no map open, such as tests: the cards, the solved lines, and the scene that arrows attach to. */
export function solveMap(board: Board, layer: Layer): { scene: MapScene; geometry: Geometry } {
  const rects = cardRects(board, layer)
  const geometry = computeGeometry(board, rects, layer.links, undefined, layer.reconnects)
  const lines = new Map<string, readonly Point[]>()
  for (const r of board.relationships) {
    const shape = geometry.edges.get(editedId(r.id)) ?? geometry.edges.get(r.id)
    if (shape) lines.set(r.id, shape.points)
  }
  return { scene: { rects, lines }, geometry }
}

/**
 * The last map solved for a board and a layer. The Send menu, the Yours list and the Overview each ask for the same map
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
  const rectsOf = () => (rects ??= cardRects(board, layer))
  const linesOf = () => (lines ??= mapSceneOf(board, layer).lines)

  const componentRef = (c: Board['components'][number]): PartRef => ({ type: 'component', id: c.id, label: c.label })
  const relationshipRef = (r: Board['relationships'][number]): ConnectionRef => ({ type: 'relationship', id: r.id, label: r.label, from: r.from, to: r.to })
  const proposals = new Map(layer.proposals.map((p): [string, PartRef] => [p.id, { type: 'new-part', id: p.id, label: p.label }]))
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
        for (const p of layer.proposals) {
          const rect = all[p.id] ?? { x: p.x, y: p.y, width: p.width, height: p.height }
          const ref = proposals.get(p.id)
          if (ref) found.push({ ref, rect })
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
    part: (id) => proposals.get(id) ?? (placed(id) ? components.get(id) : undefined) ?? { type: 'missing', id },
    connection: (id) => {
      const r = board.relationships.find((x) => x.id === id)
      // The router draws a line for every connection between two different parts of the board.
      if (r && !map && r.from !== r.to && components.has(r.from) && components.has(r.to)) return relationshipRef(r)
      return scene.connections.find((c) => c.ref.id === id)?.ref
    },
  }
  return scene
}

const nearLine = (line: readonly Point[], p: Point) => lineWithin(line, p, REACH)
const round2 = (n: number) => Math.round(n * 100) / 100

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
function outlineOf(mark: Extract<Mark, { kind: 'stroke' | 'rect' | 'ellipse' }>): { path: Point[]; closed: boolean } {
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
  if (mark.kind === 'rect')
    return {
      path: [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + height },
        { x, y: y + height },
      ],
      closed: true,
    }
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

/**
 * The part or connection an arrow end lies on. A part wins over a connection that runs under it.
 * On a connection, `at` says where along the drawn line: 0 at its start, 1 at its end.
 */
function resolveEnd(scene: Scene, end: MarkEnd, board: Board): Pointed {
  if (end.type === 'part') return scene.part(end.id)
  if (end.type === 'relationship') {
    const found = scene.connection(end.id)
    if (found) return { ...found, at: round2(end.t ?? 0.5) }
    return board.relationships.some((r) => r.id === end.id) ? { type: 'point' } : { type: 'missing', id: end.id }
  }
  const part = scene.parts.find(({ rect }) => contains(inflate(rect, REACH), end))
  if (part) return part.ref
  let best: { ref: ConnectionRef; t: number; distance: number } | undefined
  for (const { ref, line } of scene.connections) {
    const on = nearestOnLine(line, end)
    if (on && on.distance <= REACH && (!best || on.distance < best.distance)) best = { ref, t: on.t, distance: on.distance }
  }
  return best ? { ...best.ref, at: round2(best.t) } : { type: 'point' }
}

/** What the note's target said in this revision. */
function snapshotOf(board: Board, note: Note): Snapshot | undefined {
  const target = note.target
  if (target.type === 'board') return { type: 'board', title: board.title, goal: board.goal }
  if (target.type === 'component') {
    const c = board.components.find((x) => x.id === target.id)
    return c ? { type: 'component', label: c.label, summary: c.summary } : undefined
  }
  const r = board.relationships.find((x) => x.id === target.id)
  if (!r) return undefined
  const name = (id: string) => board.components.find((c) => c.id === id)?.label ?? id
  return { type: 'relationship', label: r.label, kind: r.kind, from: name(r.from), to: name(r.to) }
}

const withNote = (note: string | undefined) => (note === undefined ? {} : { note })

function describeMark(scene: Scene, board: Board, mark: Mark): FeedbackItem | SkipReason {
  switch (mark.kind) {
    case 'stroke':
    case 'rect':
    case 'ellipse': {
      const { path, closed } = outlineOf(mark)
      const found = resolveOutline(scene, path, closed)
      if (mark.note === undefined && found.encloses.length + found.touches.length === 0) return 'touches-nothing'
      return mark.kind === 'stroke'
        ? { id: mark.id, type: 'drawing', ...withNote(mark.note), ...found }
        : { id: mark.id, type: 'shape', shape: mark.kind, ...withNote(mark.note), ...found }
    }
    case 'arrow': {
      const from = resolveEnd(scene, mark.from, board)
      const to = resolveEnd(scene, mark.to, board)
      if (mark.note === undefined && from.type === 'point' && to.type === 'point') return 'points-at-nothing'
      return { id: mark.id, type: 'arrow', ...withNote(mark.note), from, to }
    }
    case 'text':
    case 'sticky': {
      if (mark.text === '' && mark.note === undefined) return 'no-text'
      const area = inflate(mark, REACH * 2)
      const on: Ref[] = scene.parts.filter(({ rect }) => overlaps(area, rect)).map((p) => p.ref)
      return { id: mark.id, type: mark.kind, text: mark.text, ...withNote(mark.note), on }
    }
  }
}

function describe(scene: Scene, board: Board, layer: Layer, entry: UserItem): FeedbackItem | SkipReason {
  switch (entry.type) {
    case 'note': {
      const n = entry.item
      const status = noteStatus(board, n)
      const target = n.target
      const about =
        target.type === 'board'
          ? { type: 'board' as const }
          : target.type === 'component'
            ? scene.part(target.id)
            : (scene.connection(target.id) ?? ({ type: 'missing', id: target.id } as const))
      const snapshot = snapshotOf(board, n)
      return { id: n.id, type: n.kind, text: n.text, about, ...(snapshot ? { snapshot } : {}), ...(status === 'current' ? {} : { status }) }
    }
    case 'link': {
      const l = entry.item
      return { id: l.id, type: 'link', from: scene.part(l.from), to: scene.part(l.to), label: l.label }
    }
    case 'reconnect': {
      const r = entry.item
      const original = board.relationships.find((x) => x.id === r.relationshipId)
      if (!original) return 'connection-gone'
      return {
        id: r.id,
        type: 'reconnect',
        connection: { id: original.id, label: original.label, kind: original.kind },
        was: { from: scene.part(original.from), to: scene.part(original.to) },
        now: { from: scene.part(r.from ?? original.from), to: scene.part(r.to ?? original.to) },
      }
    }
    case 'proposal': {
      const p = entry.item
      const links = layer.links
        .filter((l) => l.from === p.id || l.to === p.id)
        .map((l) => ({
          id: l.id,
          direction: l.from === p.id ? ('to' as const) : ('from' as const),
          part: scene.part(l.from === p.id ? l.to : l.from),
          label: l.label,
        }))
      const area = inflate(p, 60)
      const near = scene.parts.filter(({ ref, rect }) => ref.id !== p.id && overlaps(area, rect)).map((x) => x.ref)
      return { id: p.id, type: 'new-part', label: p.label, summary: p.summary, links, near }
    }
    case 'mark':
      return describeMark(scene, board, entry.item)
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
    const fingerprint = fingerprintValue(entry.item)
    const changed = before.get(id) !== fingerprint
    if (!changed && answered.has(id)) {
      record.push({ id, fingerprint })
      continue
    }
    const item = describe(scene, board, layer, entry)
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
 * that shows what a send would do reads this one draft, so the Send count, the Yours count and the Overview agree.
 */
export function previewFeedback(board: Board, layer: Layer, scene?: MapScene): FeedbackDraft {
  return buildFeedback(board, layer, { id: 'feedback-preview', now: new Date(0), scene })
}

/** What the agent will be told about one mark, or the reason the mark says nothing it could use. */
export function describeMarkFor(board: Board, layer: Layer, mark: Mark, scene?: MapScene): FeedbackItem | SkipReason {
  return describeMark(sceneOf(board, layer, scene), board, mark)
}

/** The feedback file as it is written to `.anatomy/feedback.json`. */
export function serializeFeedback(feedback: Feedback): string {
  return `${JSON.stringify(feedback, null, 2)}\n`
}
