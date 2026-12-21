import type { Edge, EdgeMarker, Node } from '@xyflow/react'
import { hueOf, litInk } from '../board/hue'
import { plannedConnections } from '../board/planned'
import type { Board, BoardConnection, SourceKind } from '../board/schema'
import { KIND_WORDS } from '../app/labels'
import type { Selection } from '../app/state'
import { cardText, groupAreas, summaryRoom } from '../layout/cards'
import { overlaps, type Rect } from '../layout/geometry'
import { groupBand, NAME_CUT_X, NAME_LEFT, NAME_MIDDLE, nameRoom, nameScaleCap } from './bands'
import { clusterOf, countPairs } from './bundles'
import { LABEL_GROWTH, LABEL_ROOM, pillHeight } from './labelPlacement'
import { areaTint, labelTint } from './labelTint'
import { computeGeometry, type EdgeShape, type Geometry } from './mapGeometry'
import { LINE_INK } from './kinds'
import { lineWords } from './lineWords'
import { noteBadgeLabel, type ItemState } from '../status/state'
import { NO_MARKS, type RevisionKind, type RevisionMarkers } from './revisionMarkers'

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

// The map reads these with the graph. They sit apart because the first script needs them and the rest of this file loads with the map.
export type { Geometry }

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
  label: string
  /** The whole sentences of the summary that the card holds. It may be empty. */
  summary: string
  sourceKind: SourceKind
  /** What the open revision did to this part, until it is marked seen. */
  revision?: RevisionKind | undefined
  /** The revision has just arrived: the card or its bead comes in. */
  arriving?: boolean | undefined
}
/** A part the open revision removed, drawn where it was. */
export interface GhostData extends Record<string, unknown> {
  label: string
  width: number
  height: number
  arriving: boolean
}
export interface GroupData extends Record<string, unknown> {
  label: string
  hue: number
  /** The largest scale the name is drawn at, so it never grows past its area. See `nameScaleCap`. */
  nameCap: number
  /** The widest the words of the name may be, in map units. */
  nameRoom: number
  /** The area glides with its cards after a drop, and so does the name. */
  gliding: boolean
  /** The group areas under the name, placed from the start of its cutout, so the cutout matches the map. See `areaTint`. */
  nameTint: string
}
export interface EdgeData extends Record<string, unknown> {
  relationshipId: string
  label: string
  kind: BoardConnection['kind']
  /** The words the label draws: its name, ` +n` for the others of its pair. Empty on a line whose pair shares another's label, which names itself on hover. */
  shown: string
  /** The connection is planned, not built: its line is dashed. */
  planned: boolean
  active: boolean
  highlighted: boolean
  /**
   * The ink of the line while it is lit, as the name of a token: the hue of the group at the end it leads to, the path color
   * on a walkthrough step, or the user's color on a line whose end they moved. The line takes it as `--lit`.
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
  /** What the open revision did to this connection, until it is marked seen. */
  revision?: RevisionKind | undefined
  /** Which side of the label the revision's bead sits on: the first that keeps off every card. */
  revisionAt?: TabSide | undefined
  arriving?: boolean | undefined
}

export type TabSide = 'left' | 'right' | 'above' | 'below'
const TAB_SIDES: readonly TabSide[] = ['left', 'right', 'above', 'below']
/**
 * The bead of a connection, on the board at label scale 1: its size, and its distance from the edge of the label's box.
 * The box holds 10px of padding at the sides and 4px above and below around the words, so these put the bead 4px off the words.
 */
export const TAB = { size: 16, x: -6, y: 0 } as const

/**
 * The side of a label that its revision bead takes: the first of left, right, above, and below that keeps off every card,
 * at the size the label grows to just above the far view, or else at its own size. Left when none is free.
 * Left and right are level with the middle of the label.
 */
export function tabSide(x: number, y: number, width: number, lines: number, cards: readonly Rect[]): TabSide {
  const h = pillHeight(lines)
  const d = TAB.size
  const box = (side: TabSide, s: number): Rect => {
    if (side === 'left') return { x: x - (width / 2 + TAB.x + d) * s, y: y - (d * s) / 2, width: d * s, height: d * s }
    if (side === 'right') return { x: x + (width / 2 + TAB.x) * s, y: y - (d * s) / 2, width: d * s, height: d * s }
    if (side === 'above') return { x: x - (d * s) / 2, y: y - (h / 2 + TAB.y + d) * s, width: d * s, height: d * s }
    return { x: x - (d * s) / 2, y: y + (h / 2 + TAB.y) * s, width: d * s, height: d * s }
  }
  for (const s of [LABEL_ROOM, LABEL_GROWTH, 1]) {
    const side = TAB_SIDES.find((t) => !cards.some((c) => overlaps(box(t, s), c)))
    if (side) return side
  }
  return 'left'
}

/** The node of a removed part's ghost is named apart from the parts, so it never takes the place of one that comes back. */
export const GHOST_PREFIX = 'ghost:'

/**
 * The cheap update while cards move: one card, or every card of a group. Their connections are marked as moving and drawn
 * by nobody: the map hides them until the full build after the drop, so no line is redrawn per frame. Only the group areas
 * around the cards follow them. Every other shape keeps its object. A caller that draws the lines of cards in hand
 * (`carryLines`) puts them back after this.
 */
export function moveCard(board: Board, geometry: Geometry, rects: Readonly<Record<string, Rect>>, id: string | readonly string[]): Geometry {
  const ids = new Set(typeof id === 'string' ? [id] : id)
  let edges: Map<string, EdgeShape> | undefined
  for (const [edgeId, shape] of geometry.edges) {
    if ((!ids.has(shape.from) && !ids.has(shape.to)) || (shape.cheap && !shape.carried)) continue
    edges ??= new Map(geometry.edges)
    const { carried: _carried, ...stale } = shape
    edges.set(edgeId, { ...stale, cheap: true })
  }
  const around = new Set(board.components.flatMap((c) => (ids.has(c.id) && c.group !== undefined ? [c.group] : [])))
  let groups = geometry.groups
  if (around.size > 0) {
    // The whole board is kept, so the padding is the one of the full build, which a large board makes wider.
    const areas = groupAreas({ ...board, groups: board.groups.filter((g) => around.has(g.id)) }, rects)
    groups = geometry.groups.map((g) => (areas[g.id] ? { ...g, ...areas[g.id] } : g))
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
const NO_IDS: ReadonlySet<string> = new Set()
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
  noteCounts: ReadonlyMap<string, number>,
  cache: GraphCache,
  /** The cards being dragged. They are never dimmed. */
  held?: readonly string[],
  /** Cards a drop just pushed aside. They glide to their new place. */
  pushed?: ReadonlySet<string>,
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
  const names = new Map(board.components.map((c) => [c.id, c.label]))
  const selectedPart = selection?.type === 'component' ? selection.id : undefined
  // Picking a part leaves its own lines strong and softens the rest. Not while a card is held, and not during a walkthrough.
  const selectedLine = selection?.type === 'relationship' ? selection.id : undefined
  // A part or a line selected is a spotlight: what it touches stays, the rest steps far back.
  // A bundle selected keeps the parts of its two ends and its own connections.
  const bundle = selection?.type === 'bundle' ? selection : undefined
  const bundled = new Set<string>()
  const softening = (selectedPart !== undefined || selectedLine !== undefined || bundle !== undefined) && !playing && held === undefined
  const touching = new Set<string>()
  if (softening && bundle) {
    const clusters = clusterOf(board)
    const pair = countPairs(clusters, board.relationships).find((p) => p.a === bundle.a && p.b === bundle.b)
    for (const id of pair?.connectionIds ?? []) bundled.add(id)
    // The parts the connections touch stay. The rest of the two groups steps back with everything else.
    for (const c of board.relationships) if (bundled.has(c.id)) touching.add(c.from).add(c.to)
  } else if (softening) {
    if (selectedPart !== undefined) {
      touching.add(selectedPart)
      for (const r of board.relationships) {
        if (r.from === selectedPart) touching.add(r.to)
        if (r.to === selectedPart) touching.add(r.from)
      }
    } else if (selection?.type === 'relationship') {
      const r = board.relationships.find((x) => x.id === selection.id)
      if (r) touching.add(r.from).add(r.to)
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
        gliding: movedGroups.has(g.id),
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
  const counts = new Map<string, { out: number; in: number }>()
  for (const r of board.relationships) {
    for (const [id, way] of [
      [r.from, 'out'],
      [r.to, 'in'],
    ] as const) {
      const count = counts.get(id) ?? { out: 0, in: 0 }
      count[way]++
      counts.set(id, count)
    }
  }
  const cards = board.components.map((c) => {
    const rect = rects[c.id] ?? { x: 0, y: 0, width: 0, height: 0 }
    const marked = revision.parts.get(c.id)
    // What the count of notes said on the card, in words for a screen reader.
    const notes = noteCounts.get(c.id) ?? 0
    const notesLabel = notes > 0 ? ` ${noteBadgeLabel(notes, noteStates.get(c.id)?.state ?? 'unsent', noteStates.get(c.id)?.count ?? notes)}.` : ''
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
        dimmed: playing && !highlight.has(c.id) && c.id !== selectedPart && !held?.includes(c.id),
        faded: softening && !touching.has(c.id),
        width: rect.width,
        height: rect.height,
        far,
        label: c.label,
        summary: cardText(c.summary, rect.width, summaryRoom(c, rect)),
        sourceKind: c.source.kind,
        ...(marked ? { revision: marked.kind, arriving: arriving.has(c.id) } : {}),
      },
      selected: c.id === selectedPart,
      ...(held?.includes(c.id) ? { className: 'held' } : pushed?.has(c.id) ? { className: 'pushed' } : {}),
      connectable: false,
      deletable: false,
      // A part keeps its role when the map takes it out of the tab order, as the far view does.
      ariaRole: 'group',
      // The name is the part and its group. The summary is the description, so a screen reader does not read it as the name.
      ariaLabel: groupLabel.get(c.group ?? '') ? `${c.label}, in ${groupLabel.get(c.group ?? '')}` : c.label,
      // A revision marker comes first, so it is heard before the summary it may be about.
      domAttributes: {
        'aria-description': `${marked ? `${marked.words} ` : ''}${c.summary}${notesLabel}${connectionsLabel(counts.get(c.id))}`,
        // The bead of a revision opens its word while its part is hovered, focused or selected (see `RevisionMark`).
        ...(marked ? { 'data-bead-host': '' } : {}),
      } as NonNullable<Node['domAttributes']>,
    } satisfies Node<CardData>)
  })

  const ghosts = revision.ghosts.map((g) =>
    stable(cache.nodes, {
      id: `${GHOST_PREFIX}${g.id}`,
      type: 'ghost',
      position: { x: g.rect.x, y: g.rect.y },
      width: g.rect.width,
      height: g.rect.height,
      measured: { width: g.rect.width, height: g.rect.height },
      data: {
        label: g.label,
        width: g.rect.width,
        height: g.rect.height,
        arriving: arriving.has(g.id),
      },
      selectable: false,
      draggable: false,
      focusable: false,
      connectable: false,
      deletable: false,
      ariaRole: 'img',
      ariaLabel: `${g.label}, removed in revision ${board.revision}`,
    } satisfies Node<GhostData>),
  )

  // What a connection's revision bead keeps off: every card and every ghost. Worked out on the first marked connection.
  let obstacles: Rect[] | undefined
  const tabObstacles = () => (obstacles ??= [...Object.values(rects), ...revision.ghosts.map((g) => g.rect)])
  // The hue of each part's group, by the place of the group on the board. A part with no group has none.
  const hueOfGroup = new Map(board.groups.map((g, i) => [g.id, hueOf(i)] as const))
  const hueOfPart = new Map(board.components.map((c) => [c.id, c.group === undefined ? undefined : hueOfGroup.get(c.group)] as const))
  const edges: Edge[] = []
  const words = lineWords(board)
  const planned = plannedConnections(board)
  for (const r of board.relationships) {
    const shape = geometry.edges.get(r.id)
    if (!shape) continue
    const { from, to } = r
    const selected = selection?.type === 'relationship' && selection.id === r.id
    const active = selected || bundled.has(r.id) || (selectedPart !== undefined && (from === selectedPart || to === selectedPart))
    const highlighted = playing && highlight.has(r.id)
    // A lit line takes the color of where it leads, seen from the selected part: the far end of one of its lines, else the target.
    // The path of a walkthrough wins over every other case.
    const lit = highlighted ? 'var(--line-strong)' : litInk(hueOfPart.get(to === selectedPart ? from : to))
    const color = active || highlighted ? lit : LINE_INK
    const marked = revision.lines.get(r.id)
    const shown = words.get(r.id) ?? ''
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
        hidden: shape.cheap === true && shape.carried === undefined,
        interactionWidth: 28,
        markerEnd: markerFor(color),
        ariaLabel: `${names.get(from) ?? from} ${r.kind === 'unknown' ? 'connects to' : KIND_WORDS[r.kind]} ${names.get(to) ?? to}: ${r.label}${marked ? `. ${marked.words}` : ''}`,
        data: {
          relationshipId: r.id,
          label: r.label,
          kind: r.kind,
          shown,
          planned: planned.has(r.id),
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
          labelHidden: shape.labelHidden === true || shown === '',
          moving: shape.cheap === true && shape.carried !== 'whole',
          tint: labelTint(
            geometry.groups,
            shape.labelX,
            shape.labelY,
            shape.labelWidth,
            shape.labelLines,
            shape.labelHidden === true || shown === '',
            far && selected,
          ),
          noRoom: geometry.noRoom?.get(shape.id) ?? '',
          ...(marked
            ? {
                revision: marked.kind,
                revisionAt: tabSide(shape.labelX, shape.labelY, shape.labelWidth, shape.labelLines, tabObstacles()),
                arriving: arriving.has(r.id),
              }
            : {}),
        },
      } satisfies Edge<EdgeData>),
    )
  }
  const nodes = [...groups, ...ghosts, ...cards]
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
  /** Notes and questions per part ID. */
  noteCounts: ReadonlyMap<string, number> = new Map(),
): { nodes: Node[]; edges: Edge[] } {
  const geometry = computeGeometry(board, rects)
  return assembleGraph(board, rects, geometry, selection, highlight, noteCounts, new GraphCache())
}
