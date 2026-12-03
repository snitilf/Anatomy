import { hueOf } from '../board/hue'
import type { Board } from '../board/schema'
import { groupAreas } from '../layout/cards'
import { overlaps, type Point, type Rect } from '../layout/geometry'
import type { Link, Reconnect } from '../layer/model'
import { groupBand, groupNameRect } from './bands'
import {
  LABEL_GROWTH,
  LABEL_ROOM,
  labelFits,
  pillRect,
  placeLabel,
  Pills,
  RunIndex,
  stepsWithoutRoom,
  textArea,
  type LabelContext,
  type ShownLabel,
} from './labelPlacement'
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

/**
 * Where every line and label of the map goes. The feedback and the sidebar need it without a map, so it is apart from
 * `buildGraph.ts`, which turns it into what React Flow draws and loads with the map.
 */

/** Edge IDs of the user's links start with this. A board ID cannot contain a colon, so they never clash. */
export const MANUAL_PREFIX = 'manual:'
/** The line of a connection whose ends the user moved, as the user wants it. Its original stays, dimmed, under its own ID. */
export const EDITED_PREFIX = 'edit:'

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

/** The box of a connection's label, grown by `room`. */
export function pillBox(shape: Pick<EdgeShape, 'labelX' | 'labelY' | 'labelWidth' | 'labelLines'>, room = 1): Rect {
  return pillRect({ x: shape.labelX, y: shape.labelY, width: shape.labelWidth, lines: shape.labelLines }, room)
}

/** The box around the cards and the group areas, which is what Fit frames. */
function frameOf(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y }
}

/** The edge ID of a link the user drew. */
export const manualId = (id: string) => `${MANUAL_PREFIX}${id}`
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
