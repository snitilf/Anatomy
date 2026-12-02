import type { Edge, EdgeMarker, Node } from '@xyflow/react'
import { hueOf, litInk } from '../board/hue'
import type { Board, BoardConnection, SourceKind } from '../board/schema'
import { KIND_WORDS } from '../app/labels'
import type { Selection } from '../app/state'
import { groupAreas, GROUP_PADDING, summaryLinesFor } from '../layout/cards'
import { overlaps, type Point, type Rect } from '../layout/geometry'
import { MARK_WORDS } from '../layer/markWords'
import type { Link, Mark, Proposal, Reconnect } from '../layer/model'
import { groupBand, groupNameRect, NAME_CUT_X, NAME_LEFT, NAME_MIDDLE, nameRoom, nameScaleCap } from './bands'
import { clusterOf, linesOf, countPairs } from './bundles'
import {
  stepsWithoutRoom,
  LABEL_GROWTH,
  LABEL_ROOM,
  labelFits,
  pillHeight,
  pillRect,
  placeLabel,
  RunIndex,
  textArea,
  type LabelContext,
  Pills,
  type ShownLabel,
} from './labelPlacement'
import { areaTint, labelTint } from './labelTint'
import { cardCorners, freeCorner, type Corner } from './startMarks'
import {
  Drawn,
  lineHitsCards,
  Obstacles,
  planEdges,
  RIP_UP_PASSES,
  rounded,
  routeConnectionSteps,
  spreadOffBorders,
  type EdgeEnds,
  type Route,
  type Side,
  type Sides,
  type Spread,
} from './routing'
import { LINE_INK } from './kinds'
import type { ItemState } from '../status/state'
import { walkthroughStartIdsOf, walkthroughStartsOf, startsLabel } from '../scenarios/starts'
import { NO_MARKS, type RevisionKind, type RevisionMarkers } from './revisionMarkers'
import { must } from '../util/must.ts'

/** Edge IDs of the user's links start with this. A board ID cannot contain a colon, so they never clash. */
export const MANUAL_PREFIX = 'manual:'
/** The line of a connection whose ends the user moved, as the user wants it. Its original stays, dimmed, under its own ID. */
export const EDITED_PREFIX = 'edit:'
/** Node IDs of text and sticky notes on the map. */
export const MARK_PREFIX = 'mark:'

export { GROUP_PADDING }

/** The end of a card's description: how many connections it has, and which way they run. Nothing for a card with none. */
function connectionsLabel(count: { out: number; in: number } | undefined): string {
  if (!count) return ''
  const all = count.out + count.in
  const noun = all === 1 ? 'connection' : 'connections'
  if (count.out === 0 || count.in === 0) return ` ${all} ${noun} ${count.out === 0 ? 'in' : 'out'}.`
  return ` ${all} ${noun}: ${count.out} out, ${count.in} in.`
}

/**
 * Every connection joins the same two hidden handles on its cards. The line is drawn from its own path, so it never
 * depends on which side it leaves from. A handle that changed while a card moved made React Flow drop the edge for a frame.
 */
export const EDGE_OUT_HANDLE = 'edge-out'
export const EDGE_IN_HANDLE = 'edge-in'

export type { Side }

export interface CardData extends Record<string, unknown> {
  componentId: string
  /** A walkthrough step is about this part. */
  highlighted: boolean
  /** A walkthrough is playing and this part is not in the step. */
  dimmed: boolean
  /** A part or a line is selected and this part is not touching it: it steps far back. */
  faded: boolean
  /** The size of the card on the board, which decides whether its tile carries a name in the far view, and on how many lines. */
  width: number
  height: number
  /** The map is in the far view: the card is a tile, which carries a name and a hover name. */
  far: boolean
  /** How many of the user's notes and questions are attached to this part. */
  noteCount: number
  /** Where those notes stand in the round trip: the state that wins among them. */
  noteState: ItemState
  /** How many of those notes are in that state. */
  noteStateCount: number
  label: string
  summary: string
  sourceKind: SourceKind
  hasLesson: boolean
  /** The walkthroughs that start at this part, by title. Empty for most parts. */
  starts: readonly string[]
  /** The walkthrough that a click on the start mark plays: the first one the mark names. Absent when no walkthrough starts here. */
  startId?: string | undefined
  /** The corner of the card that its start mark sits in: the first one that no line label covers at any zoom. */
  startCorner: Corner
  /** How many summary lines fit on the card at its size. */
  summaryLines: number
  /** What the open revision did to this part, until it is marked seen. */
  revision?: RevisionKind | undefined
  /** The revision has just arrived: the card or its tab comes in. */
  arriving?: boolean | undefined
}
/** A part the open revision removed, drawn where it was. */
export interface GhostData extends Record<string, unknown> {
  label: string
  arriving: boolean
}
export interface ManualEdgeData extends Record<string, unknown> {
  linkId: string
  /** The words on the pill: the link's label, or "Your link". */
  text: string
  hasLabel: boolean
  active: boolean
  /** A part is selected and this link is not one of its own. */
  faded: boolean
  path: string
  labelX: number
  labelY: number
  labelWidth: number
  labelLines: number
  /** No free place for the label: it shows in full when the line is hovered or selected. */
  labelHidden: boolean
  /** The line is hidden while a card moves. */
  moving: boolean
  /** The group areas under the label, so its cutout can match their tint on every side of an edge. See `labelTint`. */
  tint: string
  /** The label scales, in tenths, at which the label has no room and is not drawn. See `stepsWithoutRoom`. */
  noRoom: string
}
export interface GroupData extends Record<string, unknown> {
  label: string
  hue: number
  /** The largest scale the name is drawn at, so it never grows past its area. See `nameScaleCap`. */
  nameCap: number
  /** The widest the words of the name may be, in map units. */
  nameRoom: number
  /** The group areas under the name, placed from the start of its cutout, so the cutout matches the map. See `areaTint`. */
  nameTint: string
}
export interface EdgeData extends Record<string, unknown> {
  relationshipId: string
  label: string
  kind: BoardConnection['kind']
  active: boolean
  highlighted: boolean
  /**
   * The ink of the line while it is lit, as the name of a token: the hue of the group at the end it leads to, the path color
   * on a walkthrough step, or the color of the user's own line. The line takes it as `--lit`.
   */
  lit: string
  dimmed: boolean
  /** A part is selected and this connection is not one of its own. */
  faded: boolean
  /** The drawn line. It leaves each card from a side and keeps out of the other cards. */
  path: string
  /** Where the label sits and how wide it is. Chosen to stay off card text and off other labels. */
  labelX: number
  labelY: number
  labelWidth: number
  labelLines: number
  /** No free place for the label: it shows in full when the line is hovered or selected. */
  labelHidden: boolean
  /** The line is hidden while a card moves. */
  moving: boolean
  /** The group areas under the label, so its cutout can match their tint on every side of an edge. See `labelTint`. */
  tint: string
  /** The label scales, in tenths, at which the label has no room and is not drawn. See `stepsWithoutRoom`. */
  noRoom: string
  /** The user moved an end: the line is drawn where the user wants it, and `ghost` is the original, dimmed. */
  edited: boolean
  ghost?: string
  /** What the open revision did to this connection, until it is marked seen. */
  revision?: RevisionKind | undefined
  /** Which side of the label the revision's tab sits on: the first that keeps off every card. */
  revisionAt?: TabSide | undefined
  arriving?: boolean | undefined
}

export type TabSide = 'above' | 'below' | 'left' | 'right'
const TAB_SIDES: readonly TabSide[] = ['above', 'below', 'left', 'right']
/** The tab of a connection, on the board at label scale 1: its height, its width for each word, and its gap from the label. */
const TAB = { height: 16, gap: 2, width: { new: 34, changed: 60 } } as const

/**
 * The side of a label that its revision tab takes: the first of above, below, left, and right that keeps off every card,
 * at the size the label grows to just above the far view, or else at its own size. Above when none is free.
 */
export function tabSide(x: number, y: number, width: number, lines: number, kind: RevisionKind, cards: readonly Rect[]): TabSide {
  const h = pillHeight(lines)
  const tw = TAB.width[kind]
  const box = (side: TabSide, s: number): Rect => {
    if (side === 'above') return { x: x - (tw * s) / 2, y: y - (h / 2 + TAB.gap + TAB.height) * s, width: tw * s, height: TAB.height * s }
    if (side === 'below') return { x: x - (tw * s) / 2, y: y + (h / 2 + TAB.gap) * s, width: tw * s, height: TAB.height * s }
    if (side === 'left') return { x: x - (width / 2 + TAB.gap + tw) * s, y: y - (TAB.height * s) / 2, width: tw * s, height: TAB.height * s }
    return { x: x + (width / 2 + TAB.gap) * s, y: y - (TAB.height * s) / 2, width: tw * s, height: TAB.height * s }
  }
  for (const s of [LABEL_ROOM, LABEL_GROWTH, 1]) {
    const side = TAB_SIDES.find((t) => !cards.some((c) => overlaps(box(t, s), c)))
    if (side) return side
  }
  return 'above'
}

export interface ProposalData extends Record<string, unknown> {
  proposalId: string
  width: number
  height: number
  far: boolean
  label: string
  summary: string
  summaryLines: number
  noteCount: number
  noteState: ItemState
  noteStateCount: number
}

export interface MarkNodeData extends Record<string, unknown> {
  mark: Extract<Mark, { kind: 'text' | 'sticky' }>
}

/** What the user added that the map draws as nodes and lines: proposed parts, moved connection ends, text, and sticky notes. */
export interface UserParts {
  proposals: readonly Proposal[]
  reconnects: readonly Reconnect[]
  marks: readonly Mark[]
  /** A text or sticky note in motion, drawn at this spot and size until it is dropped. */
  moving?: { id: string; x: number; y: number; width?: number; height?: number } | undefined
  /** The mark or proposed part being typed in place. Its node hides under the editor. */
  editing?: string | undefined
}

/** Text and sticky notes sit above the ink layer, which sits above the cards and the connection labels. */
export const MARK_NODE_Z = 1160

/** The node of a removed part's ghost is named apart from the parts, so it never takes the place of one that comes back. */
export const GHOST_PREFIX = 'ghost:'

const NO_USER_PARTS: UserParts = { proposals: [], reconnects: [], marks: [] }

export interface GroupBox {
  id: string
  label: string
  x: number
  y: number
  width: number
  height: number
  /** Which of the four group hues the area takes, 1 to 4: the place of the group on the board, in turn. See `hueOf`. */
  hue: number
}

function groupBounds(board: Board, rects: Readonly<Record<string, Rect>>): GroupBox[] {
  const areas = groupAreas(board, rects)
  return board.groups.flatMap((g, i) => {
    const area = areas[g.id]
    return area ? [{ id: g.id, label: g.label, hue: hueOf(i), ...area }] : []
  })
}

/** Where one connection is drawn and where its label sits. Identical shapes keep the same object. */
export interface EdgeShape {
  id: string
  from: string
  to: string
  /** The drawn line. It leaves each card from a side and keeps out of the other cards. */
  path: string
  /** Where the label sits and how wide it is. Chosen to stay off card text and off other labels. */
  labelX: number
  labelY: number
  labelWidth: number
  labelLines: number
  /** The sampled points of the drawn line, kept so a later build can check that the line still keeps clear of the cards. */
  points: readonly Point[]
  runs?: readonly (readonly [Point, Point])[]
  /** The label has no free place on the line: it shows when the line is hovered or selected. */
  labelHidden?: true
  /** No path kept the wanted spacing to the other lines: some run lies closer to another than `TRACK`. */
  crowded?: true
  /** Hidden while a card moves: the shape is stale until the full build. Never kept by a later build. */
  cheap?: true
}

/** Everything the map draws that depends on where the cards are. The slow part of a build. */
export interface Geometry {
  edges: ReadonlyMap<string, EdgeShape>
  groups: readonly GroupBox[]
  /** Both ends of every drawn connection, in drawing order. */
  ends: readonly EdgeEnds[]
  /** Where the cards were when the lines were last fully solved. A card that has since moved or changed size is the one that changes the picture. */
  solved: Readonly<Record<string, Rect>>
  /**
   * The label scales, in tenths, at which each label has no room, by edge ID, as a list split by spaces: the map leaves
   * the label out at those scales. A label with room at every scale has no entry.
   */
  noRoom?: ReadonlyMap<string, string>
}

export { LABEL_GROWTH }

function pillBox(shape: Pick<EdgeShape, 'labelX' | 'labelY' | 'labelWidth' | 'labelLines'>, room = 1): Rect {
  return pillRect({ x: shape.labelX, y: shape.labelY, width: shape.labelWidth, lines: shape.labelLines }, room)
}

/** The box around the cards and the group areas, which is what Fit frames. */
function frameOf(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y }
}

const manualId = (id: string) => `${MANUAL_PREFIX}${id}`
export const editedId = (id: string) => `${EDITED_PREFIX}${id}`

/** The side of a card that a point on its edge lies on. */
function sideAt(card: Rect | undefined, p: Point | undefined): Side | undefined {
  if (!card || !p) return undefined
  if (p.x === card.x) return 'left'
  if (p.x === card.x + card.width) return 'right'
  if (p.y === card.y) return 'top'
  return p.y === card.y + card.height ? 'bottom' : undefined
}

/**
 * Routes every line, then places every label so it keeps off all of them.
 *
 * Pass the `previous` geometry of the same board and links to keep the picture steady: a connection whose two cards
 * did not move keeps its line, and its label keeps its place, as long as they are still clear of the moved cards and
 * every other label. Only the connections of moved cards, and those that a moved card now covers, are solved again.
 */
export function computeGeometry(
  board: Board,
  rects: Readonly<Record<string, Rect>>,
  links: readonly Link[] = [],
  previous?: Geometry,
  reconnects: readonly Reconnect[] = [],
): Geometry {
  const steps = geometrySteps(board, rects, links, previous, reconnects)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/**
 * The same solve as `computeGeometry`, in steps. It yields after each line is routed and after each label is placed,
 * so a caller can spread the work over several frames. Run to the end it returns exactly what `computeGeometry` returns.
 */
export function* geometrySteps(
  board: Board,
  rects: Readonly<Record<string, Rect>>,
  links: readonly Link[] = [],
  previous?: Geometry,
  reconnects: readonly Reconnect[] = [],
): Generator<void, Geometry, void> {
  // The board's parts and the user's proposed parts. Both are cards the lines keep out of.
  const boxOf = new Map<string, Rect>(Object.entries(rects))
  const boxes = [...boxOf.values()]
  const groups = groupBounds(board, rects)
  const groupRect = new Map<string, Rect>(groups.map((g) => [g.id, g]))
  const groupOfCard = new Map<string, string | undefined>(board.components.map((c) => [c.id, c.group]))
  const ownGroups = (end: EdgeEnds): Rect[] => {
    const out: Rect[] = []
    for (const card of [end.from, end.to]) {
      const g = groupOfCard.get(card)
      const r = g === undefined ? undefined : groupRect.get(g)
      if (r) out.push(r)
    }
    return out
  }
  const obstacles = new Obstacles(boxes, groups)
  const drawn = links.filter((l) => boxOf.has(l.from) && boxOf.has(l.to))
  const editOf = new Map(reconnects.map((e) => [e.relationshipId, e]))
  const ends: EdgeEnds[] = []
  const texts = new Map<string, string>()
  for (const r of board.relationships) {
    ends.push(r)
    // The question mark icon on an unknown connection is wider than the character, so the width is measured with two.
    const text = r.kind === 'unknown' ? `?? ${r.label}` : r.label
    const edit = editOf.get(r.id)
    const from = edit?.from ?? r.from
    const to = edit?.to ?? r.to
    if (edit && from !== to && boxOf.has(from) && boxOf.has(to)) {
      // The label moves with the line the user drew. The original keeps its line only.
      ends.push({ id: editedId(r.id), from, to })
      texts.set(editedId(r.id), text)
      texts.set(r.id, '')
    } else texts.set(r.id, text)
  }
  for (const l of drawn) ends.push({ id: manualId(l.id), from: l.from, to: l.to })
  // The chip adds a few characters, so the width is measured with them.
  for (const l of drawn) texts.set(manualId(l.id), l.label === '' ? 'Your link' : `You ${l.label}`)

  // The cards that moved since the lines were last solved.
  const movedBoxes: Rect[] = []
  const movedIds = new Set<string>()
  if (previous) {
    for (const [id, box] of boxOf) {
      const was = previous.solved[id]
      if (!was || was.x !== box.x || was.y !== box.y || was.width !== box.width || was.height !== box.height) {
        movedIds.add(id)
        movedBoxes.push(box)
      }
    }
  }
  // A line whose cards did not move, and that is still clear of the moved cards, leaves and arrives on the sides it had.
  const held = new Map<string, Sides>()
  for (const end of ends) {
    const shape = previous?.edges.get(end.id)
    if (!shape || shape.cheap || shape.from !== end.from || shape.to !== end.to) continue
    if (movedIds.has(end.from) || movedIds.has(end.to) || lineHitsCards(shape.points, movedBoxes)) continue
    const out = sideAt(boxOf.get(end.from), shape.points[0])
    const into = sideAt(boxOf.get(end.to), shape.points[shape.points.length - 1])
    if (out && into) held.set(end.id, { out, in: into })
  }
  const plans = planEdges(rects, ends, obstacles, held)
  const kept = (end: EdgeEnds): EdgeShape | undefined => {
    const shape = previous?.edges.get(end.id)
    if (!shape || shape.cheap || shape.from !== end.from || shape.to !== end.to) return undefined
    if (movedIds.has(end.from) || movedIds.has(end.to)) return undefined
    // Another card's move can change where this line meets its cards, when they share a side with it.
    const plan = plans.get(end.id)
    const first = shape.points[0]
    const last = shape.points[shape.points.length - 1]
    if (!plan || !first || !last || first.x !== plan.a.x || first.y !== plan.a.y || last.x !== plan.b.x || last.y !== plan.b.y) return undefined
    if (lineHitsCards(shape.points, movedBoxes)) return undefined
    // A group that grew or moved may now have its name under the line.
    return shape.runs?.some(([p, q]) => obstacles.blocksBand(p, q)) ? undefined : shape
  }

  // Draw every line first, so each label can keep off all of them. Lines that stay come first, so the rest route
  // around them. The rest go shortest first, then by ID, so a line keeps its track from one build to the next.
  type Slot = { id: string; from: string; to: string; text: string; route: Route; stays: EdgeShape | undefined }
  const stayed: (Slot | undefined)[] = ends.map(() => undefined)
  const fresh: number[] = []
  ends.forEach((end, i) => {
    const stays = kept(end)
    if (!stays) {
      fresh.push(i)
      return
    }
    const route: Route = {
      d: stays.path,
      points: stays.points as Point[],
      ...(stays.runs ? { runs: stays.runs as [Point, Point][] } : {}),
      ...(stays.crowded ? { crowded: true as const } : {}),
    }
    stayed[i] = { id: end.id, from: end.from, to: end.to, text: texts.get(end.id) ?? '', route, stays }
  })
  const reach = (i: number) => {
    const plan = plans.get((ends[i] as EdgeEnds).id)
    return plan ? Math.abs(plan.a.x - plan.b.x) + Math.abs(plan.a.y - plan.b.y) : Infinity
  }
  const lengths = new Map(fresh.map((i) => [i, reach(i)]))
  fresh.sort((i, j) => (lengths.get(i) as number) - (lengths.get(j) as number) || ((ends[i] as EdgeEnds).id < (ends[j] as EdgeEnds).id ? -1 : 1))
  /** Routes the lines that are not kept, in this order, around the ones that stay and the ones drawn before. */
  const routeAll = function* (order: readonly number[]): Generator<void, (Slot | undefined)[], void> {
    const drawn = new Drawn()
    const placed = [...stayed]
    for (const r of stayed) if (r?.route.runs) drawn.add(r.route.runs)
    for (const i of order) {
      const end = ends[i] as EdgeEnds
      const plan = plans.get(end.id)
      if (!plan || !boxOf.has(end.from) || !boxOf.has(end.to)) continue
      const route = yield* routeConnectionSteps(plan, boxes, drawn, obstacles, ownGroups(end))
      placed[i] = { id: end.id, from: end.from, to: end.to, text: texts.get(end.id) ?? '', route, stays: undefined }
      if (route.runs) drawn.add(route.runs)
      yield
    }
    return placed
  }
  let slots = yield* routeAll(fresh)
  // A line that found no room is routed again before the rest, which then work round it. This repeats while it helps.
  for (let pass = 0; pass < RIP_UP_PASSES; pass++) {
    const crowded = fresh.filter((i) => slots[i]?.route.crowded)
    if (crowded.length === 0) break
    const first = new Set(crowded)
    const again = yield* routeAll([...crowded, ...fresh.filter((i) => !first.has(i))])
    if (again.filter((r, i) => r?.route.crowded && fresh.includes(i)).length >= crowded.length) break
    slots = again
  }
  // Runs in the lane just outside a group that the line does not belong to move one lane out, with no new search.
  const spread: Spread[] = []
  const spreadSlot: number[] = []
  slots.forEach((slot, i) => {
    if (!slot?.route.runs || slot.route.runs.length === 0) return
    const runs = slot.route.runs
    spread.push({
      points: [(runs[0] as [Point, Point])[0], ...runs.map((r) => r[1])],
      own: ownGroups(ends[i] as EdgeEnds),
      fixed: slot.stays !== undefined || slot.route.crowded === true,
    })
    spreadSlot.push(i)
  })
  for (const n of spreadOffBorders(spread, obstacles)) {
    const slot = slots[spreadSlot[n] as number] as Slot
    slot.route = rounded((spread[n] as Spread).points)
  }
  const routes = slots.filter((r) => r !== undefined)

  const lines = new RunIndex()
  routes.forEach((r, i) => lines.add(i, r.route.runs ?? []))
  const movedAreas = movedBoxes.map(textArea)
  const taken = new Pills()
  const roomy = new Pills()
  const placedLabels: ShownLabel[] = []
  const take = (shape: Pick<EdgeShape, 'labelX' | 'labelY' | 'labelWidth' | 'labelLines'>) => {
    taken.add(pillBox(shape, LABEL_GROWTH))
    roomy.add(pillBox(shape, LABEL_ROOM))
    placedLabels.push({ x: shape.labelX, y: shape.labelY, width: shape.labelWidth, lines: shape.labelLines })
  }
  const edges = new Map<string, EdgeShape>()
  const context: LabelContext = {
    cards: boxes,
    areas: boxes.map(textArea),
    bands: groups.map(groupBand),
    taken,
    roomy,
    placed: placedLabels,
    names: groups.map((g) => groupNameRect(g, LABEL_ROOM)),
    lines,
    own: -1,
    ...(boxes.length > 0 ? { frame: frameOf([...boxes, ...groups]) } : {}),
  }
  const shapeOf = (r: (typeof routes)[number], label: { x: number; y: number; width: number; lines: number; hidden?: true }): EdgeShape => ({
    id: r.id,
    from: r.from,
    to: r.to,
    path: r.route.d,
    labelX: label.x,
    labelY: label.y,
    labelWidth: label.width,
    labelLines: label.lines,
    ...(label.hidden ? { labelHidden: true as const } : {}),
    points: r.route.points,
    ...(r.route.runs ? { runs: r.route.runs } : {}),
    ...(r.route.crowded ? { crowded: true as const } : {}),
  })
  const place = (r: (typeof routes)[number], i: number) => {
    if (r.text === '') {
      const middle = r.route.points[Math.floor(r.route.points.length / 2)] ?? { x: 0, y: 0 }
      edges.set(r.id, shapeOf(r, { ...middle, width: 0, lines: 0 }))
      return
    }
    const label = placeLabel(r.route.runs ?? [], r.text, { ...context, own: i })
    if (!label.hidden) take({ labelX: label.x, labelY: label.y, labelWidth: label.width, labelLines: label.lines })
    edges.set(r.id, shapeOf(r, label))
  }
  // A label stays where it was while no moved card's text, no group name, no label placed before it, and no line is under it.
  const later: number[] = []
  // A label held back is tried again first, before the labels that stay take their places: room may have freed up.
  for (const [i, r] of routes.entries()) {
    const old = r.stays
    if (!old || !old.labelHidden || r.text === '') continue
    const label = placeLabel(r.route.runs ?? [], r.text, { ...context, own: i })
    yield
    if (label.hidden) {
      edges.set(r.id, old)
      continue
    }
    take({ labelX: label.x, labelY: label.y, labelWidth: label.width, labelLines: label.lines })
    edges.set(r.id, shapeOf(r, label))
  }
  for (const [i, r] of routes.entries()) {
    if (edges.has(r.id)) continue
    const old = r.stays
    if (old && r.text === '') {
      edges.set(r.id, old)
      continue
    }
    if (old && old.labelWidth > 0) {
      const box = pillBox(old)
      const clear = !movedAreas.some((a) => overlaps(box, a)) && labelFits(box, { ...context, own: i }, undefined)
      if (clear) {
        take(old)
        edges.set(r.id, old)
        continue
      }
    }
    later.push(i)
  }
  for (const i of later) {
    place(routes[i] as (typeof routes)[number], i)
    yield
  }
  return { edges, groups, ends, solved: rects, noRoom: noRoomOf(edges, boxes, groups) }
}

/**
 * The scales at which each shown label has no room, from `stepsWithoutRoom`. Labels held back or with no words have none, and
 * neither has the original of a line whose end the user moved: the map draws its label on the moved line.
 */
function noRoomOf(edges: ReadonlyMap<string, EdgeShape>, cards: readonly Rect[], groups: readonly GroupBox[]): Map<string, string> {
  const shown = [...edges.values()].filter((e) => !e.labelHidden && e.labelWidth > 0 && !edges.has(editedId(e.id)))
  const steps = stepsWithoutRoom(
    shown.map((e) => ({ x: e.labelX, y: e.labelY, width: e.labelWidth, lines: e.labelLines })),
    cards,
    groups.map((g) => (scale: number) => groupNameRect(g, scale)),
  )
  const out = new Map<string, string>()
  shown.forEach((e, i) => {
    const list = steps[i] as number[]
    if (list.length > 0) out.set(e.id, list.join(' '))
  })
  return out
}

/**
 * The cheap update while a card moves. The connections of that card are marked as moving and drawn by nobody: the map
 * hides them until the full build after the drop, so no line is redrawn per frame. Only the group area around the
 * card follows it. Every other shape keeps its object.
 */
export function moveCard(board: Board, geometry: Geometry, rects: Readonly<Record<string, Rect>>, id: string): Geometry {
  let edges: Map<string, EdgeShape> | undefined
  for (const [edgeId, shape] of geometry.edges) {
    if ((shape.from !== id && shape.to !== id) || shape.cheap) continue
    edges ??= new Map(geometry.edges)
    edges.set(edgeId, { ...shape, cheap: true })
  }
  const group = board.components.find((c) => c.id === id)?.group
  let groups = geometry.groups
  if (group !== undefined) {
    const members = board.components.filter((c) => c.group === group)
    const area = groupAreas({ ...board, groups: board.groups.filter((g) => g.id === group), components: members }, rects)[group]
    if (area) groups = geometry.groups.map((g) => (g.id === group ? { ...g, ...area } : g))
  }
  return { edges: edges ?? geometry.edges, groups, ends: geometry.ends, solved: geometry.solved, ...(geometry.noRoom ? { noRoom: geometry.noRoom } : {}) }
}

/** Reuses the previous object when nothing in it changed, so React and React Flow skip the work. */
export class GraphCache {
  readonly nodes = new Map<string, Node>()
  readonly edges = new Map<string, Edge>()
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = Object.keys(x)
  return keys.length === Object.keys(y).length && keys.every((k) => x[k] === y[k])
}

function stable<T extends Node | Edge>(cache: Map<string, T>, next: T): T {
  const prev = cache.get(next.id)
  if (prev) {
    const a: Record<string, unknown> = prev
    const b: Record<string, unknown> = next
    const keys = Object.keys(b)
    if (keys.length === Object.keys(a).length && keys.every((k) => sameValue(a[k], b[k]))) return prev
  }
  cache.set(next.id, next)
  return next
}

/**
 * An arrowhead is one marker per ink. Its box is 20 board units, the size of its own drawing, and it is measured in board units
 * and not in the width of the line it ends: the kinds of line differ by dash and width only, so a dotted line of 1.5 and a solid
 * one of 1.25 carry the same head, and a selected line does not grow its head. The size on screen comes from the map's style, which
 * scales the head with `--label-scale` (see `Canvas.module.css`) so it stays at about 8 px from 45 to 100 percent.
 */
const MARKER_BOX = 20
/** One empty list for every part that no walkthrough starts at, so such cards compare equal from one build to the next. */
const NO_STARTS: readonly string[] = []
const NO_IDS: ReadonlySet<string> = new Set()
/** The label scales a start mark is checked at: from 100 percent down to the far end of the title level. */
const START_SCALES = [1, 1.2, 1.4, 1.7, 2, LABEL_ROOM]
const markers = new Map<string, EdgeMarker>()
function markerFor(color: string): EdgeMarker {
  let marker = markers.get(color)
  if (!marker) {
    marker = { type: 'arrowclosed', color, width: MARKER_BOX, height: MARKER_BOX, markerUnits: 'userSpaceOnUse', strokeWidth: 0 }
    markers.set(color, marker)
  }
  return marker
}

/** Turns the geometry and the current selection into React Flow nodes and edges. Cheap, so it runs on every change. */
export function assembleGraph(
  board: Board,
  rects: Readonly<Record<string, Rect>>,
  geometry: Geometry,
  selection: Selection | undefined,
  highlight: ReadonlySet<string> | undefined,
  links: readonly Link[],
  noteCounts: ReadonlyMap<string, number>,
  cache: GraphCache,
  /** The card being dragged. It is never dimmed. */
  held?: string,
  /** Cards a drop just pushed aside. They glide to their new place. */
  pushed?: ReadonlySet<string>,
  user: UserParts = NO_USER_PARTS,
  /** The far view: the lines are out of the picture, so they leave the tab order. They stay in the page. */
  far = false,
  /** The state of the notes on each part, for the badge. A part with notes and no entry shows as not sent. */
  noteStates: ReadonlyMap<string, { state: ItemState; count: number }> = new Map(),
  /** What the open revision added, changed, and removed, until it is marked seen. */
  revision: RevisionMarkers = NO_MARKS,
  /** The parts, lines, and ghosts of a revision that has just arrived, which come in. */
  arriving: ReadonlySet<string> = NO_IDS,
): { nodes: Node[]; edges: Edge[] } {
  const playing = highlight !== undefined && highlight.size > 0
  const names = new Map([...board.components.map((c) => [c.id, c.label] as const), ...user.proposals.map((p) => [p.id, p.label] as const)])
  const editOf = new Map(user.reconnects.map((e) => [e.relationshipId, e]))
  const selectedPart = selection?.type === 'component' ? selection.id : undefined
  // Picking a part leaves its own lines strong and softens the rest. Not while a card is held, and not during a walkthrough.
  const selectedLine = selection?.type === 'relationship' || selection?.type === 'link' ? selection.id : undefined
  // A part or a line selected is a spotlight: what it touches stays, the rest steps far back.
  // A bundle selected keeps the parts of its two ends and its own connections.
  const bundle = selection?.type === 'bundle' ? selection : undefined
  const bundled = new Set<string>()
  const softening = (selectedPart !== undefined || selectedLine !== undefined || bundle !== undefined) && !playing && held === undefined
  const touching = new Set<string>()
  if (softening && bundle) {
    const clusters = clusterOf(board, user.proposals)
    const all = linesOf(board, links, user.reconnects)
    const pair = countPairs(clusters, all).find((p) => p.a === bundle.a && p.b === bundle.b)
    for (const id of pair?.connectionIds ?? []) bundled.add(id)
    // The parts the connections touch stay. The rest of the two groups steps back with everything else.
    for (const c of all) if (bundled.has(c.id)) touching.add(c.from).add(c.to)
  } else if (softening) {
    if (selectedPart !== undefined) {
      touching.add(selectedPart)
      for (const r of board.relationships) {
        const edit = editOf.get(r.id)
        const from = edit?.from ?? r.from
        const to = edit?.to ?? r.to
        if (from === selectedPart) touching.add(to)
        if (to === selectedPart) touching.add(from)
      }
      for (const l of links) {
        if (l.from === selectedPart) touching.add(l.to)
        if (l.to === selectedPart) touching.add(l.from)
      }
    } else if (selection?.type === 'relationship') {
      const r = board.relationships.find((x) => x.id === selection.id)
      const edit = r ? editOf.get(r.id) : undefined
      if (r) touching.add(edit?.from ?? r.from).add(edit?.to ?? r.to)
    } else if (selection?.type === 'link') {
      const l = links.find((x) => x.id === selection.id)
      if (l) touching.add(l.from).add(l.to)
    }
  }

  const movedGroups = new Set<string>()
  if (pushed && pushed.size > 0) {
    for (const g of geometry.groups) {
      const members = board.components.filter((c) => c.group === g.id)
      if (members.length > 0 && members.every((c) => pushed.has(c.id))) movedGroups.add(g.id)
    }
  }
  const groups = geometry.groups.map((g) =>
    stable(cache.nodes, {
      id: `group:${g.id}`,
      type: 'group-area',
      position: { x: g.x, y: g.y },
      width: g.width,
      height: g.height,
      data: {
        label: g.label,
        hue: g.hue,
        nameCap: nameScaleCap(g),
        nameRoom: nameRoom(g),
        nameTint: areaTint(geometry.groups, g.x + NAME_LEFT - NAME_CUT_X, g.y + NAME_MIDDLE, groupBand(g)),
      },
      selectable: false,
      draggable: false,
      focusable: false,
      connectable: false,
      deletable: false,
      zIndex: -1,
      // An area that moved as a whole, with all its cards, glides with them.
      ...(movedGroups.has(g.id) ? { className: 'pushed' } : {}),
    } satisfies Node<GroupData>),
  )

  const groupLabel = new Map(board.groups.map((g) => [g.id, g.label]))
  const startsByPart = walkthroughStartsOf(board)
  const startIdsByPart = walkthroughStartIdsOf(board)
  const counts = new Map<string, { out: number; in: number }>()
  // A link with an end off the map has no line drawn, so the count on a card leaves it out too.
  for (const r of linesOf(
    board,
    links.filter((l) => l.from in rects && l.to in rects),
    user.reconnects,
  )) {
    for (const [id, way] of [
      [r.from, 'out'],
      [r.to, 'in'],
    ] as const) {
      const count = counts.get(id) ?? { out: 0, in: 0 }
      count[way]++
      counts.set(id, count)
    }
  }
  // The line labels as drawn at each label scale, for the cards that carry a start mark. Worked out on the first such card.
  const pills = new Map<number, Rect[]>()
  const labelsAt = (scale: number): Rect[] => {
    let boxes = pills.get(scale)
    if (!boxes) {
      boxes = [...geometry.edges.values()].filter((e) => !e.labelHidden && !e.cheap).map((e) => pillBox(e, scale))
      pills.set(scale, boxes)
    }
    return boxes
  }
  const cards = board.components.map((c) => {
    const rect = rects[c.id] ?? { x: 0, y: 0, width: 0, height: 0 }
    const starts = startsByPart.get(c.id) ?? NO_STARTS
    // The count of notes sits in the top right corner of a card with no lesson, so the start mark keeps out of it.
    const marked = revision.parts.get(c.id)
    const countAtTopRight = (noteCounts.get(c.id) ?? 0) > 0 && c.lesson === undefined
    const corners = cardCorners(countAtTopRight)
    return stable(cache.nodes, {
      id: c.id,
      type: 'card',
      position: { x: rect.x, y: rect.y },
      width: rect.width,
      height: rect.height,
      // The map never applies measured sizes back to its nodes. Without this React Flow forgets the card's handles each
      // time the card object changes, and every line of a held card is gone until the next measurement.
      measured: { width: rect.width, height: rect.height },
      data: {
        componentId: c.id,
        highlighted: playing && highlight.has(c.id),
        dimmed: playing && !highlight.has(c.id) && c.id !== selectedPart && c.id !== held,
        faded: softening && !touching.has(c.id),
        width: rect.width,
        height: rect.height,
        far,
        noteCount: noteCounts.get(c.id) ?? 0,
        noteState: noteStates.get(c.id)?.state ?? 'unsent',
        noteStateCount: noteStates.get(c.id)?.count ?? noteCounts.get(c.id) ?? 0,
        label: c.label,
        summary: c.summary,
        sourceKind: c.source.kind,
        hasLesson: c.lesson !== undefined,
        starts,
        startId: startIdsByPart.get(c.id)?.[0],
        startCorner: starts.length > 0 ? (freeCorner(rect, corners, START_SCALES, labelsAt) ?? must(corners[0])) : 'tr',
        summaryLines: summaryLinesFor(c, rect, noteCounts.get(c.id) ?? 0),
        ...(marked ? { revision: marked.kind, arriving: arriving.has(c.id) } : {}),
      },
      selected: c.id === selectedPart,
      ...(c.id === held ? { className: 'held' } : pushed?.has(c.id) ? { className: 'pushed' } : {}),
      connectable: true,
      deletable: false,
      // A part keeps its role when the map takes it out of the tab order, as the far view does.
      ariaRole: 'group',
      // The name is the part and its group. The summary is the description, so a screen reader does not read it as the name.
      ariaLabel: groupLabel.get(c.group ?? '') ? `${c.label}, in ${groupLabel.get(c.group ?? '')}` : c.label,
      // After the summary, a part that a walkthrough starts at says so, since the marker on its corner is a picture.
      // A revision marker comes first, so it is heard before the summary it may be about.
      domAttributes: {
        'aria-description': `${marked ? `${marked.words} ` : ''}${c.summary}${starts.length > 0 ? ` ${startsLabel(starts)}.` : ''}${connectionsLabel(counts.get(c.id))}`,
      } as NonNullable<Node['domAttributes']>,
    } satisfies Node<CardData>)
  })

  const ghosts = far
    ? []
    : revision.ghosts.map((g) =>
        stable(cache.nodes, {
          id: `${GHOST_PREFIX}${g.id}`,
          type: 'ghost',
          position: { x: g.rect.x, y: g.rect.y },
          width: g.rect.width,
          height: g.rect.height,
          measured: { width: g.rect.width, height: g.rect.height },
          data: { label: g.label, arriving: arriving.has(g.id) },
          selectable: false,
          draggable: false,
          focusable: false,
          connectable: false,
          deletable: false,
          ariaRole: 'img',
          ariaLabel: `${g.label}, removed in revision ${board.revision}`,
        } satisfies Node<GhostData>),
      )

  const selectedProposal = selection?.type === 'proposal' ? selection.id : undefined
  const proposals = user.proposals.flatMap((p) => {
    const rect = rects[p.id]
    if (!rect) return []
    return [
      stable(cache.nodes, {
        id: p.id,
        type: 'proposal',
        position: { x: rect.x, y: rect.y },
        width: rect.width,
        height: rect.height,
        measured: { width: rect.width, height: rect.height },
        data: {
          proposalId: p.id,
          width: rect.width,
          height: rect.height,
          far,
          label: p.label,
          summary: p.summary,
          summaryLines: summaryLinesFor({ label: p.label }, rect, noteCounts.get(p.id) ?? 0),
          noteCount: noteCounts.get(p.id) ?? 0,
          noteState: noteStates.get(p.id)?.state ?? 'unsent',
          noteStateCount: noteStates.get(p.id)?.count ?? noteCounts.get(p.id) ?? 0,
        },
        selected: p.id === selectedProposal,
        ...(p.id === user.editing ? { className: 'editing' } : p.id === held ? { className: 'held' } : pushed?.has(p.id) ? { className: 'pushed' } : {}),
        connectable: true,
        deletable: false,
        ariaRole: 'group',
        ariaLabel: p.label,
        domAttributes: { 'aria-description': `${p.summary}${connectionsLabel(counts.get(p.id))}` } as NonNullable<Node['domAttributes']>,
      } satisfies Node<ProposalData>),
    ]
  })

  const selectedMark = selection?.type === 'mark' ? selection.id : undefined
  const notes = user.marks.flatMap((m) => {
    if (m.kind !== 'text' && m.kind !== 'sticky') return []
    const at = user.moving?.id === m.id ? { ...m, ...user.moving } : m
    return [
      stable(cache.nodes, {
        id: `${MARK_PREFIX}${m.id}`,
        type: m.kind === 'text' ? 'mark-text' : 'mark-sticky',
        position: { x: at.x, y: at.y },
        width: at.width,
        height: at.height,
        measured: { width: at.width, height: at.height },
        data: { mark: m },
        selected: m.id === selectedMark,
        ...(m.id === user.editing ? { className: 'editing' } : {}),
        connectable: false,
        deletable: false,
        zIndex: MARK_NODE_Z,
        ariaLabel: `${MARK_WORDS[m.kind]}: ${m.text || 'empty'}`,
      } satisfies Node<MarkNodeData>),
    ]
  })

  // What a connection's revision tab keeps off: every card and every ghost. Worked out on the first marked connection.
  let obstacles: Rect[] | undefined
  const tabObstacles = () => (obstacles ??= [...Object.values(rects), ...revision.ghosts.map((g) => g.rect)])
  // The hue of each part's group, by the place of the group on the board. A part with no group, and a part of the user, has none.
  const hueOfGroup = new Map(board.groups.map((g, i) => [g.id, hueOf(i)] as const))
  const hueOfPart = new Map(board.components.map((c) => [c.id, c.group === undefined ? undefined : hueOfGroup.get(c.group)] as const))
  const edges: Edge[] = []
  for (const r of board.relationships) {
    const original = geometry.edges.get(r.id)
    const edit = editOf.get(r.id)
    const moved = edit ? geometry.edges.get(editedId(r.id)) : undefined
    const shape = moved ?? original
    if (!shape || !original) continue
    const from = moved ? (edit?.from ?? r.from) : r.from
    const to = moved ? (edit?.to ?? r.to) : r.to
    const selected = selection?.type === 'relationship' && selection.id === r.id
    const active = selected || bundled.has(r.id) || (selectedPart !== undefined && (from === selectedPart || to === selectedPart))
    const highlighted = playing && highlight.has(r.id)
    // A lit line takes the color of where it leads, seen from the selected part: the far end of one of its lines, else the target.
    // The path of a walkthrough wins over every other case, and the user's own line keeps the user's color.
    const lit = highlighted ? 'var(--line-strong)' : moved ? 'var(--yours-ink)' : litInk(hueOfPart.get(to === selectedPart ? from : to))
    const color = active || highlighted ? lit : moved ? 'var(--yours-ink)' : LINE_INK
    const marked = revision.lines.get(r.id)
    edges.push(
      stable(cache.edges, {
        id: r.id,
        type: 'relationship',
        source: from,
        target: to,
        sourceHandle: EDGE_OUT_HANDLE,
        targetHandle: EDGE_IN_HANDLE,
        selected,
        focusable: !far,
        deletable: false,
        hidden: shape.cheap === true,
        interactionWidth: 28,
        markerEnd: markerFor(color),
        ariaLabel: `${names.get(from) ?? from} ${r.kind === 'unknown' ? 'connects to' : KIND_WORDS[r.kind]} ${names.get(to) ?? to}: ${r.label}${moved ? '. You moved its end.' : ''}${marked ? `. ${marked.words}` : ''}`,
        data: {
          relationshipId: r.id,
          label: r.label,
          kind: r.kind,
          active,
          highlighted,
          lit,
          dimmed: playing && !highlighted,
          faded: softening && !active,
          path: shape.path,
          labelX: shape.labelX,
          labelY: shape.labelY,
          labelWidth: shape.labelWidth,
          labelLines: shape.labelLines,
          labelHidden: shape.labelHidden === true,
          moving: shape.cheap === true,
          tint: labelTint(geometry.groups, shape.labelX, shape.labelY, shape.labelWidth, shape.labelLines, shape.labelHidden === true, far && selected),
          noRoom: geometry.noRoom?.get(shape.id) ?? '',
          edited: moved !== undefined,
          ...(moved ? { ghost: original.path } : {}),
          ...(marked
            ? {
                revision: marked.kind,
                revisionAt: tabSide(shape.labelX, shape.labelY, shape.labelWidth, shape.labelLines, marked.kind, tabObstacles()),
                arriving: arriving.has(r.id),
              }
            : {}),
        },
      } satisfies Edge<EdgeData>),
    )
  }
  for (const l of links) {
    const shape = geometry.edges.get(manualId(l.id))
    if (!shape) continue
    const selected = selection?.type === 'link' && selection.id === l.id
    const active = selected || bundled.has(l.id) || (selectedPart !== undefined && (l.from === selectedPart || l.to === selectedPart))
    edges.push(
      stable(cache.edges, {
        id: manualId(l.id),
        type: 'manual-link',
        source: l.from,
        target: l.to,
        sourceHandle: EDGE_OUT_HANDLE,
        targetHandle: EDGE_IN_HANDLE,
        selected,
        focusable: !far,
        deletable: false,
        hidden: shape.cheap === true,
        interactionWidth: 28,
        markerEnd: markerFor('var(--yours-ink)'),
        ariaLabel: `Your link from ${names.get(l.from) ?? l.from} to ${names.get(l.to) ?? l.to}${l.label === '' ? '' : `: ${l.label}`}`,
        data: {
          linkId: l.id,
          text: l.label === '' ? 'Your link' : l.label,
          hasLabel: l.label !== '',
          active,
          faded: softening && !active,
          path: shape.path,
          labelX: shape.labelX,
          labelY: shape.labelY,
          labelWidth: shape.labelWidth,
          labelLines: shape.labelLines,
          labelHidden: shape.labelHidden === true,
          moving: shape.cheap === true,
          tint: labelTint(geometry.groups, shape.labelX, shape.labelY, shape.labelWidth, shape.labelLines, shape.labelHidden === true, far && selected),
          noRoom: geometry.noRoom?.get(shape.id) ?? '',
        },
      } satisfies Edge<ManualEdgeData>),
    )
  }

  const nodes = [...groups, ...ghosts, ...cards, ...proposals, ...notes]
  forget(cache.nodes, nodes)
  forget(cache.edges, edges)
  return { nodes, edges }
}

function forget<T extends { id: string }>(cache: Map<string, T>, live: readonly T[]): void {
  if (cache.size === live.length) return
  const ids = new Set(live.map((x) => x.id))
  for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id)
}

export function buildGraph(
  board: Board,
  rects: Readonly<Record<string, Rect>>,
  selection: Selection | undefined,
  /** IDs of the parts and connections a walkthrough step is about. Undefined or empty shows everything. */
  highlight?: ReadonlySet<string>,
  /** Links the user drew. A link whose end is missing is not drawn. */
  links: readonly Link[] = [],
  /** Notes and questions per part ID. */
  noteCounts: ReadonlyMap<string, number> = new Map(),
): { nodes: Node[]; edges: Edge[] } {
  const geometry = computeGeometry(board, rects, links)
  return assembleGraph(board, rects, geometry, selection, highlight, links, noteCounts, new GraphCache())
}
