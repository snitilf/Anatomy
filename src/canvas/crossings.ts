import type { Board } from '../board/schema'
import type { Point, Rect } from '../layout/geometry'
import { groupAreas } from '../layout/groupArea'
import { groupBand, groupNameRect } from './bands'
import { labelScale } from './far'
import { lineWords } from './lineWords'
import {
  LABEL_CLEAR,
  LABEL_GROWTH,
  LABEL_ROOM,
  paintedRect,
  pillRect,
  placeLabel,
  roomAmongCards,
  Pills,
  RunIndex,
  textArea,
  wrap,
  type LabelContext,
  type ShownLabel,
} from './labelPlacement'
import { Drawn, Obstacles, planEdges, RIP_UP_PASSES, routeConnection, type EdgeEnds, type Route } from './routing'

type Segment = readonly [Point, Point]

/** True when two segments cross at a point inside both. Touching at an end, or running along each other, is not a crossing. */
export function segmentsCross([p, q]: Segment, [r, s]: Segment): boolean {
  const side = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
  return side(r, s, p) * side(r, s, q) < 0 && side(p, q, r) * side(p, q, s) < 0
}

/** How many times the lines cross one another, given the straight runs of each line. */
export function countCrossings(lines: readonly (readonly Segment[])[]): number {
  let count = 0
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      for (const s of lines[i] as readonly Segment[]) for (const t of lines[j] as readonly Segment[]) if (segmentsCross(s, t)) count++
    }
  }
  return count
}

/** How the lines of a layout read: how often they cross, and the connections whose label finds no place inside the board. */
export interface LineCheck {
  crossings: number
  unplaced: string[]
  /**
   * The gaps to open for labels that are placed but have no room to show at the zoom that fits the board (`FITTED`): the
   * gap between each such label and the card or group name it reaches first. Cards from `across` move right, and cards from
   * `down` move down, by `by`: what the label still needs on both sides of it.
   */
  cramped: { id: string; across?: number; down?: number; by: number }[]
}

/**
 * The map area a board opens in on the narrowest window with the sidebar docked, 1280x800, less what Fit keeps around the
 * board and clear of the toolbars. The layout opens the gap where a label has less room than it needs at the zoom that fits
 * the board here (D250); a label that still has none is left out and counted (D241). It is a constant: the layout never
 * reads the window size.
 */
const FITTED = { width: 878, height: 582 }

/**
 * Draws the board's lines and labels with the cards at these places, the way the map does: the lines shortest first,
 * each around the cards, the group names, and the lines before it, with the second passes for crowded lines; then each
 * label in the order of the board. Used to choose between layouts and to make room where a label does not fit.
 * One difference: a connection to a card behind and on another row stays side to side here, where the map may give it
 * one bend. With that bend the layout would count fewer crossings for shapes with more backward connections.
 * Connections in `skip` are left out.
 */
export function checkLines(board: Board, rects: Readonly<Record<string, Rect>>, skip: ReadonlySet<string> = new Set()): LineCheck {
  const boxes = Object.values(rects)
  const areas = groupAreas(board, rects)
  // The group areas with their names. A line's own groups are found among these same objects.
  const groupRect = new Map(board.groups.flatMap((g) => (areas[g.id] ? [[g.id, { ...(areas[g.id] as Rect), label: g.label }] as const] : [])))
  const groups = [...groupRect.values()]
  const groupOf = new Map(board.components.map((c) => [c.id, c.group]))
  const obstacles = new Obstacles(boxes, groups)
  const ends: EdgeEnds[] = board.relationships.filter((r) => r.from !== r.to && rects[r.from] && rects[r.to] && !skip.has(r.id))
  const plans = planEdges(rects, ends)
  const reach = (e: EdgeEnds) => {
    const plan = plans.get(e.id)
    return plan ? Math.abs(plan.a.x - plan.b.x) + Math.abs(plan.a.y - plan.b.y) : Infinity
  }
  const order = [...ends].sort((a, b) => reach(a) - reach(b) || (a.id < b.id ? -1 : 1))
  const ownGroups = (e: EdgeEnds) =>
    [e.from, e.to].flatMap((id) => {
      const g = groupOf.get(id)
      const area = g === undefined ? undefined : groupRect.get(g)
      return area ? [area] : []
    })
  const routeAll = (list: readonly EdgeEnds[]) => {
    const drawn = new Drawn()
    const routes = new Map<string, Route>()
    for (const e of list) {
      const plan = plans.get(e.id)
      if (!plan) continue
      const route = routeConnection(plan, boxes, drawn, obstacles, ownGroups(e))
      if (route.runs) drawn.add(route.runs)
      routes.set(e.id, route)
    }
    return routes
  }
  let routes = routeAll(order)
  // As the map does: lines that found no room are routed again first, while that helps.
  for (let pass = 0; pass < RIP_UP_PASSES; pass++) {
    const crowded = order.filter((e) => routes.get(e.id)?.crowded)
    if (crowded.length === 0) break
    const first = new Set(crowded)
    const again = routeAll([...crowded, ...order.filter((e) => !first.has(e))])
    if (order.filter((e) => again.get(e.id)?.crowded).length >= crowded.length) break
    routes = again
  }
  const lines = [...routes.values()].map((route) => route.runs ?? route.points.slice(1).map((p, i) => [route.points[i] as Point, p] as const))

  // The labels, in the order of the board, as the map places them on a first build.
  const drawnLines = ends.filter((e) => routes.has(e.id))
  const index = new RunIndex()
  drawnLines.forEach((e, i) => index.add(i, routes.get(e.id)?.runs ?? []))
  const taken = new Pills()
  const roomy = new Pills()
  const placed: ShownLabel[] = []
  const frame = boundsOf([...boxes, ...groups])
  const context: LabelContext = {
    cards: boxes,
    areas: boxes.map(textArea),
    bands: groups.map(groupBand),
    taken,
    roomy,
    placed,
    names: groups.map((g) => groupNameRect(g, LABEL_ROOM)),
    lines: index,
    own: -1,
    frame,
  }
  // How much labels grow at the zoom that fits the board, so their text is not under 12 px on screen.
  const needed = labelScale(Math.min(FITTED.width / frame.width, FITTED.height / frame.height), false)
  // The cards and the group names as large as they are drawn at that zoom: what a label needs room from.
  const near = [...boxes, ...groups.map((g) => groupNameRect(g, needed))]
  const words = lineWords(board)
  const unplaced: string[] = []
  const cramped: LineCheck['cramped'] = []
  drawnLines.forEach((e, i) => {
    const r = board.relationships.find((x) => x.id === e.id)
    const said = words.get(e.id) ?? ''
    const text = r?.kind === 'unknown' && said !== '' ? `?? ${said}` : said
    if (text.trim() === '' || !wrap(text)) return
    const spot = placeLabel(routes.get(e.id)?.runs ?? [], text, { ...context, own: i })
    if (spot.hidden) {
      unplaced.push(e.id)
      return
    }
    const room = roomAmongCards(spot, near)
    if (room < needed - 1e-6) cramped.push({ id: e.id, ...gapToOpen(spot, near, room, needed) })
    taken.add(pillRect(spot, LABEL_GROWTH))
    roomy.add(pillRect(spot, LABEL_ROOM))
    placed.push(spot)
  })
  return { crossings: countCrossings(lines), unplaced, cramped }
}

/**
 * Where to open the gap between a label and the box it reaches first as it grows from `room` to `needed`: across when that
 * box is beside the label, down when it is above or below. The box, or everything from the label on, moves away by what the
 * label grows on both sides, in steps of the grid.
 */
function gapToOpen(spot: ShownLabel, boxes: readonly Rect[], room: number, needed: number): { across?: number; down?: number; by: number } {
  let first: Rect | undefined
  let least = Infinity
  for (const b of boxes) {
    const r = roomAmongCards(spot, [b])
    if (r < least) {
      least = r
      first = b
    }
  }
  if (!first) return { by: 0 }
  const from = Math.max(1, room)
  const grows = (axis: 'width' | 'height') => paintedRect(spot, needed)[axis] - paintedRect(spot, from)[axis] + LABEL_CLEAR * 2 * (needed - from)
  const gapX = Math.abs(spot.x - (first.x + first.width / 2)) - first.width / 2
  const gapY = Math.abs(spot.y - (first.y + first.height / 2)) - first.height / 2
  const step = (v: number) => Math.max(8, Math.ceil(v / 8) * 8)
  if (gapX / spot.width >= gapY / pillRect(spot).height) return { across: first.x >= spot.x ? spot.x : first.x + first.width, by: step(grows('width')) }
  return { down: first.y >= spot.y ? spot.y : first.y + first.height, by: step(grows('height')) }
}

function boundsOf(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y }
}
