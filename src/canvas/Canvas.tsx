import {
  Background,
  BackgroundVariant,
  ReactFlow,
  type EdgeChangeset,
  type NodeChangeset,
  type NodeTypes,
  type EdgeTypes,
  type ReactFlowInstance,
  type Viewport,
  useReactFlow,
  useViewportStore,
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { DUR } from '../app/motion'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { buildSteps } from './slices'
import { sameRects, solve } from './solve'
import { currentStep, mainCommand } from '../scenarios/step'
import { deletedToast } from '../notes/undoToast'
import { useShallow } from 'zustand/react/shallow'
import { lastInputWasKeyboard, ringsShow } from '../app/inputMode'
import { isThing, playingOf } from '../app/state'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { clearSelection } from '../app/stepBack'
import { useCommands } from '../commands/context'
import { editsText, matches } from '../commands/keys'
import { CARD_MAX, CARD_MIN, groupAreas, placeCards, snap, type CardPlacement } from '../layout/cards'
import { union, type Point, type Rect, type Size } from '../layout/geometry'
import { freePlace } from '../layout/freePlace'
import { settleMoves } from '../layout/groups'
import { LANE } from '../layout/groupArea'
import { newId } from '../layer/edits'
import type { Board } from '../board/schema'
import { settled, type Boxes } from '../layer/arrow'
import { spokenMark } from '../layer/markWords'
import type { Mark } from '../layer/model'
import { cleanMark } from '../whiteboard/cleanMark'
import { CLICK_PX, DrawSurface, type Drawn } from '../whiteboard/DrawSurface'
import { DOT_NEAR, isLoneDot, markBounds, type Scene } from '../whiteboard/geometry'
import { InkLayer, type Tidied } from '../whiteboard/InkLayer'
import { LitContext, LitStore, type Pointed } from './litLabels'
import { LitPlacer } from './LitPlacer'
import { Toolbar } from '../whiteboard/Toolbar'
import { isDrawing, mapProps } from '../whiteboard/tools'
import { heldIds as heldOf, IDLE, isBusy, isHolding, next, reusesLines, type Event, type Interaction } from './interaction'
import { onTextMeasured } from './textMeasure'
import { assembleGraph, GraphCache, moveCard, type Geometry } from './buildGraph'
import { carryBundles, carryLines } from './carry'
import {
  bottomRooms,
  boxInView,
  clampViewport,
  contentBounds,
  comingSidebar,
  controlsBottom,
  coveredRight,
  coveredTop,
  backInLimits,
  bannerCover,
  revisionBannerBottom,
  overlayBottom,
  overlayTop,
  fitBounds,
  mayReachFar,
  easeOutCubic,
  frameViewport,
  freeBottom,
  holdingParts,
  MAX_ZOOM,
  type Frame,
  moveCamera,
  dragLimits,
  dragStep,
  stepZoom,
  uncoveredMiddle,
  toastPlace,
  viewportShowing,
  visibleBox,
  zoomAround,
  zoomLimits,
  type Limits,
  type MapArea,
} from './camera'
import { CameraContext, CameraSlotContext, prefersStillness, type Camera as CameraApi } from './cameraContext'
import { followEdge } from './edgePan'
import { createRide, NO_LIMITS } from './ride'
import { DIRECTIONS } from './focusOrder'
import { Camera, DetailMode, KeepInLimits, KeepSelectionInView, LabelMode, LabelScale, MapDrag, StepFocus, WheelZoom, StepOffScreen } from './CameraControls'
import { FAR_ENTER, FAR_EXIT, hiddenDetailText, labelStep, type DetailLevel } from './far'
import { focusByHand, mapItself, selectQuietly } from '../app/drawerFocus'
import { somethingInHand, takeInHand, type EdgePan } from '../app/inHand'
import { bundleSelection } from '../app/boardState'
import { onMid } from '../app/useMid'
import { blockRect, boundsOf, frameConnection } from './bundleFrame'
import { bundleWords, type BundleWords } from './bundleWords'
import { bundleGroups } from './bundles'
import { useRouteBox } from './useRouteBox'
import { blocksOf, ROUTE_SHRINK, sharedBundles, type Bundle } from './bundleRoutes'
import { frameArea } from './groupFrame'
import { groupAt } from './groupAt'
import { FarLayer, type FarGroup, type FarLit } from './FarLayer'
import { CardNode, GhostNode } from './CardNode'
import { NO_MARKS, revisionMarkers } from './revisionMarkers'
import styles from './Canvas.module.css'
import { GroupNode } from './GroupNode'
import { MapHint } from './MapHint'
import { useToasting } from './useToasting'
import { RelationshipEdge } from './RelationshipEdge'
import { inView, SNAP_PX, SnapTargets } from './snap'
import { SnapGuides, type GuideLines } from './SnapGuides'
import { useGroupDrag } from './useGroupDrag'
import { MapKeys } from './MapKeys'
import { partRules } from './emphasis'
import { Pointing } from './pointing'
import { ZoomBar } from './ZoomBar'
import { partStates, type ItemState } from '../status/state'
import { REVISION_WORDS } from '../status/revisionWords'

const nodeTypes: NodeTypes = {
  card: CardNode,
  ghost: GhostNode,
  'group-area': GroupNode,
}
const edgeTypes: EdgeTypes = { relationship: RelationshipEdge }
const ARIA_LABELS = {
  'node.a11yDescription.default': 'Press Enter to select this part. Press M to move it. Press Escape to clear the selection.',
  'edge.a11yDescription.default': 'Press Enter to select this connection. Press Escape to clear the selection.',
}

/** The map as it is drawn now. While a card moves, its lines are hidden. A full build follows the drop. */
interface View {
  board: Board
  /** The stored positions and sizes this view was built from. */
  base: CardPlacement | undefined
  rects: Record<string, Rect>
  geometry: Geometry
  /** What the map is doing: a card in hand, lines waiting for the full build, the build, a font refresh owed. */
  interaction: Interaction
  /** The cards let go last, until the build that follows their drop has landed: their lines are drawn from it meanwhile. */
  dropped?: Hold | undefined
}

const NO_PLACEMENT: CardPlacement = { positions: {}, sizes: {} }

/** Where every card is: the board's parts as laid out. */
const placeAll = (board: Board, base: CardPlacement | undefined): Record<string, Rect> => placeCards(board, base ?? NO_PLACEMENT)

/** A build with no previous geometry, from the cards where they are now: nothing in motion or unsaved moves. */
const rebuildFromRects = (v: View): View => fullView(v.board, v.base, v.rects, undefined, next(v.interaction, { type: 'rebuilt' }))

/** `previous` is the map of the same board. Lines that nothing has moved into keep their place. */
function fullView(board: Board, base: CardPlacement | undefined, rects = placeAll(board, base), previous?: Geometry, interaction: Interaction = IDLE): View {
  return { board, base, rects, geometry: solve(board, rects, previous), interaction }
}

/** The cheap update for one card that moved or changed size: its lines are hidden and its group area follows. */
function changed(view: View, id: string, rect: Rect, event: Event, carry?: Hold): View {
  const at = view.rects[id]
  if (!at || (at.x === rect.x && at.y === rect.y && at.width === rect.width && at.height === rect.height)) return view
  if (view.interaction.held?.cancelled) return view
  const rects = { ...view.rects, [id]: rect }
  const geometry = moveCard(view.board, view.geometry, rects, id)
  return { ...view, rects, geometry: carry ? withCarried(view.board, geometry, carry, rects) : geometry, interaction: next(view.interaction, event) }
}

/**
 * The map with the lines of the cards in hand drawn from the lines they had when they were picked up (`carryLines`), so
 * the lines follow the cards. The full build after the drop replaces them.
 */
function withCarried(board: Board, geometry: Geometry, { ids, before }: Hold, rects: Readonly<Record<string, Rect>>): Geometry {
  const lines = carryLines(board.relationships, before.geometry.edges, before.rects, rects, new Set(ids))
  if (lines.size === 0) return geometry
  const edges = new Map(geometry.edges)
  for (const [id, shape] of lines) edges.set(id, shape)
  return { ...geometry, edges }
}

/** Only cards that were already there moved or changed size. */
function movedOnly(view: View, rects: Record<string, Rect>): boolean {
  if (view.interaction.stale) return false
  const ids = Object.keys(rects)
  return ids.length === Object.keys(view.rects).length && ids.every((id) => view.rects[id] !== undefined)
}

/**
 * A resize, or a drop that moves cards, lands on the cheap path of a drag: the lines of every card that
 * changed are hidden, and the full build, which keeps the lines nothing touched, follows after the next paint.
 */
function settling(view: View, base: CardPlacement | undefined, rects: Record<string, Rect>, dropped?: Hold): View {
  const moved = Object.entries(rects).flatMap(([id, rect]) => {
    const was = view.rects[id]
    return was && was.x === rect.x && was.y === rect.y && was.width === rect.width && was.height === rect.height ? [] : [id]
  })
  const cheap = moved.length > 0 ? moveCard(view.board, view.geometry, rects, moved) : view.geometry
  // The lines of the cards that were just let go stay drawn, from the lines they had when the cards were picked up, at the
  // place where the cards landed, until the full build lands. No line blinks out after a drop.
  const geometry = dropped && moved.some((id) => dropped.ids.includes(id)) ? withCarried(view.board, cheap, dropped, rects) : cheap
  return { ...view, base, rects, geometry, interaction: next(view.interaction, { type: 'external', change: 'moved' }) }
}

/** The cards where another window put them, with what the user is moving here where it is: the cards in hand. */
function keepMoving(view: View, rects: Record<string, Rect>): Record<string, Rect> {
  const out = { ...rects }
  for (const id of heldOf(view.interaction) ?? []) {
    const here = view.rects[id]
    if (here && out[id]) out[id] = here
  }
  return out
}

/** The map with the cards in hand back where they were, or where another window put it meanwhile. */
function putBack(view: View, { ids, before }: Hold): View {
  const interaction = next(view.interaction, { type: 'escape' })
  if (view.base === before.base) return { ...view, rects: before.rects, geometry: before.geometry, interaction }
  const home = ids.flatMap((id) => (before.rects[id] ? [[id, before.rects[id]] as const] : []))
  const was = { ...view, interaction, rects: { ...view.rects, ...Object.fromEntries(home) } }
  return fullView(view.board, view.base, keepMoving(was, placeAll(view.board, view.base)), view.geometry, interaction)
}

/** How long one frame may spend on the build that follows a drop or a resize. */
const SLICE_MS = 8

/**
 * Solves the lines in slices, one per frame, so no frame holds the whole build. Returns what cancels it.
 * The result is the same as `computeGeometry` gives. With `bundles`, the lines of the far view are solved in the same
 * slices, so the commit that ends the build finds them kept.
 */
function solveInSlices(view: View, reuse: boolean, bundles: boolean, done: (geometry: Geometry) => void): () => void {
  const steps = buildSteps({
    board: view.board,
    rects: view.rects,
    previous: reuse ? view.geometry : undefined,
    bundles,
  })
  let frame = 0
  const run = () => {
    const start = performance.now()
    for (;;) {
      const step = steps.next()
      if (step.done) return done(step.value)
      if (performance.now() - start > SLICE_MS) break
    }
    frame = window.requestAnimationFrame(run)
  }
  frame = window.requestAnimationFrame(run)
  return () => window.cancelAnimationFrame(frame)
}

/** How long a frame of the next layout waits for that layout to be drawn. */
const FIT_WAIT_MS = 1000

/** How long the arrival of a revision runs: the longest of its fades, with a frame to spare. */
const ARRIVE_MS = 300
const NOTHING_DRAWN: readonly Mark[] = []
const NO_ARRIVALS: ReadonlySet<string> = new Set()

const DROP_PAN_MS = DUR.base
/** How far a press with the Hand may travel, in screen pixels, and still be a click. */
const HAND_SLOP = 4
/** How long cards glide when a drop pushes them aside. */
const PUSH_MS = DUR.long
/** How long past its duration a glide still counts as in flight when nothing has said it landed: a backstop only. */
const HEADING_SLACK_MS = 250

/** Runs after the next frame has been drawn, so a drop shows before the slow work starts. */
function afterPaint(run: () => void): () => void {
  let timer: number | undefined
  const frame = window.requestAnimationFrame(() => {
    timer = window.setTimeout(run, 0)
  })
  return () => {
    window.cancelAnimationFrame(frame)
    if (timer !== undefined) window.clearTimeout(timer)
  }
}

/** A card in hand, moved by a drag or resized from its corner, or every card of a group in hand. */
interface Hold {
  ids: readonly string[]
  kind: 'drag' | 'resize'
  /** The group in hand, when its cards are. */
  group?: string
  /** The map as it was when the card was picked up. Escape puts it back. */
  before: View
  /** Set synchronously by Escape. The pointer may still be down, and its moves are ignored until the release. */
  cancelled: boolean
  /** Ends the hold that Escape has on the cards. */
  release: () => void
  /** The map that moves along at its edges, for a drag by the pointer. */
  pan?: EdgePan
  /** The edges and middles of the other cards in view, for the alignment guides. */
  targets: SnapTargets
  /** Snapping reach in board pixels at the zoom of the moment. */
  reach: number
}

/** What a card in hand lines up with: the other cards in view. */
function targetsIn(rects: Readonly<Record<string, Rect>>, ids: readonly string[], viewport: Viewport, map: ReturnType<CameraApi['size']>): SnapTargets {
  const others = Object.entries(rects).flatMap(([other, r]) => (ids.includes(other) ? [] : [r]))
  return new SnapTargets(inView(others, viewport, map))
}

/**
 * Where cards that were let go come to rest: each by the same step, to the nearest place where they cover nothing, with a
 * place in view before a nearer one out of it. `rects` holds every card, those in hand where they were let go.
 */
function landing(
  view: View,
  rects: Readonly<Record<string, Rect>>,
  ids: readonly string[],
  viewport: Viewport,
  map: ReturnType<CameraApi['size']>,
): Record<string, Point> {
  const step = freePlace(view.board, rects, ids, visibleBox(viewport, map))
  return Object.fromEntries(ids.map((id) => [id, { x: Math.round((rects[id] as Rect).x + step.x), y: Math.round((rects[id] as Rect).y + step.y) }]))
}

/** The map with the cards of a group in hand moved by the same amount from where they were picked up. Its area follows exactly. */
function carried(view: View, hold: Hold, dx: number, dy: number): View {
  const { ids, group, before } = hold
  if (view.interaction.held?.cancelled) return view
  const rects = { ...view.rects }
  for (const id of ids) {
    const home = before.rects[id] as Rect
    rects[id] = { ...home, x: home.x + dx, y: home.y + dy }
  }
  const area = before.geometry.groups.find((g) => g.id === group)
  const moved = withCarried(view.board, moveCard(view.board, view.geometry, rects, ids), hold, rects)
  const geometry = area ? { ...moved, groups: moved.groups.map((g) => (g.id === group ? { ...g, x: area.x + dx, y: area.y + dy } : g)) } : moved
  return { ...view, rects, geometry, interaction: next(view.interaction, { type: 'move' }) }
}

const clampTo = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** More connections than this, or more than this many per card, and labels give way below the full-label zoom. */
const CROWDED_LINES = 20
const CROWDED_RATIO = 1.5

export function Canvas() {
  const { board, positions, sizes, placed, notes, answers, kept, sent, marks, selection, walkthrough, changes, previousBoard, cameIn } = useAppStore(
    useShallow((s) => ({
      board: s.board,
      positions: s.layer?.positions,
      sizes: s.layer?.sizes,
      placed: s.layer?.placed,
      changes: s.changes,
      previousBoard: s.previousBoard,
      notes: s.layer?.notes,
      answers: s.layer?.answers,
      kept: s.layer?.kept,
      sent: s.layer?.sent,
      marks: s.layer?.marks,
      selection: s.selection,
      walkthrough: s.walkthrough,
      // The layer is what the work of another window made of it.
      cameIn: s.layer !== undefined && s.layer === s.merged,
    })),
  )
  const stored = useMemo(() => (positions && sizes ? { positions, sizes, placed } : undefined), [positions, sizes, placed])
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const uiApi = useUiApi()
  const chosenTool = useUi((u) => u.tool)
  const spaceHand = useUi((u) => u.spaceHand)
  const tool = spaceHand ? 'hand' : chosenTool
  const [view, setView] = useState<View | undefined>(() => (board ? fullView(board, stored) : undefined))
  // The map is rebuilt in full when the board changes. When positions or sizes change from outside the map, only the
  // lines that changed are solved again.
  // What the user is moving stays where it is when another window changes any of it.
  let shown = view
  if (board && (!view || view.board !== board)) {
    shown = fullView(board, stored)
    setView(shown)
  } else if (view && stored !== view.base) {
    const moving = cameIn && isBusy(view.interaction)
    const laid = placeAll(view.board, stored)
    const rects = moving ? keepMoving(view, laid) : laid
    shown = sameRects(rects, view.rects)
      ? { ...view, base: stored, interaction: next(view.interaction, { type: 'external', change: 'same' }) }
      : movedOnly(view, rects)
        ? settling(view, stored, rects, view.dropped)
        : fullView(
            view.board,
            stored,
            rects,
            reusesLines(view.interaction) ? view.geometry : undefined,
            next(view.interaction, moving ? { type: 'external', change: 'moved' } : { type: 'rebuilt' }),
          )
    setView(shown)
  }
  // Text measured before its font faces loaded was sized with the fallback. When they are in, the map is built again, once.
  const interaction = shown?.interaction
  useEffect(
    () =>
      onTextMeasured(() =>
        setView((v) => (v ? (isBusy(v.interaction) ? { ...v, interaction: next(v.interaction, { type: 'fontsLoaded' }) } : rebuildFromRects(v)) : v)),
      ),
    [],
  )
  useEffect(() => {
    if (interaction?.stale && !isBusy(interaction)) {
      return afterPaint(() => setView((v) => (v && v.interaction.stale && !isBusy(v.interaction) ? rebuildFromRects(v) : v)))
    }
  }, [interaction])
  const viewRef = useRef(shown)
  const hold = useRef<Hold | undefined>(undefined)
  const pickedOnMap = useRef<string | undefined>(undefined)
  const playing = useRef(false)
  /** Starts move mode, for the Move part command. */
  const startMoveRef = useRef<() => void>(() => {})
  /** How the moves of the camera go while the sidebar opens or closes (`glide`). */
  const gliding = useRef<{ duration: number; ease: (time: number) => number }>(undefined)
  const guides = useRef<GuideLines>(null)
  /** Where the labels of the lit lines go. */
  const [litStore] = useState(() => new LitStore())
  /** Cards that a drop just pushed aside. They glide to their new place. */
  const [pushed, setPushed] = useState<ReadonlySet<string> | undefined>(undefined)
  const showPushed = useCallback((ids: readonly string[]) => {
    if (ids.length === 0 || prefersStillness()) return
    setPushed(new Set(ids))
  }, [])
  useEffect(() => {
    if (!pushed) return
    const timer = window.setTimeout(() => setPushed(undefined), PUSH_MS + 60)
    return () => window.clearTimeout(timer)
  }, [pushed])

  const [cache] = useState(() => new GraphCache())
  const mapBox = useRef<HTMLDivElement>(null)
  const flowRef = useRef<ReactFlowInstance | undefined>(undefined)
  const setFlow = useCallback((flow: ReactFlowInstance) => {
    flowRef.current = flow
  }, [])
  /** Labels give way on a crowded map below the full-label zoom. Only the selection's and the hovered card's show. */
  const [quiet, setQuiet] = useState(false)
  /** Three detail levels from fit zoom and zoom changes: full cards, titles with lines and labels, and the far view. */
  const [detail, setDetail] = useState<DetailLevel>('full')
  const far = detail === 'far'
  const farRef = useRef(far)
  useLayoutEffect(() => {
    farRef.current = far
  })
  /** What the pointer is on, and what lights for it. */
  const [pointing] = useState(() => new Pointing(litStore))
  const pressedAt = useRef({ x: 0, y: 0 })
  /** The card that takes focus once a group picked from the far view is in view, so a keyboard user is not dropped to the page. */
  const focusAfterPick = useRef<string | undefined>(undefined)
  /** Focus is on a button of the far layer, which goes when the map zooms in. */
  const focusInFar = useRef(false)
  useEffect(() => {
    // What was lit was lit for the other view.
    pointing.clear()
    // A count or a name that had focus goes with the far view. Focus goes to a card, not to the page.
    if (!far && focusInFar.current && !focusAfterPick.current && (!document.activeElement || document.activeElement === document.body)) {
      const sel = viewRef.current?.board ? store.getState().selection : undefined
      focusAfterPick.current = sel?.type === 'component' ? sel.id : viewRef.current?.board.components[0]?.id
    }
    focusInFar.current = false
    if (far || !focusAfterPick.current) return
    const id = focusAfterPick.current
    focusAfterPick.current = undefined
    // The cards join the tab order a moment after the view changes, so focus is tried for a few frames.
    let tries = 0
    const focus = () => {
      const card = mapBox.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
      card?.focus({ preventScroll: true })
      if (card && document.activeElement !== card && tries++ < 20) window.requestAnimationFrame(focus)
    }
    window.requestAnimationFrame(focus)
  }, [far, store, pointing])
  const takePicked = useCallback(() => {
    const id = pickedOnMap.current
    pickedOnMap.current = undefined
    return id
  }, [])

  // The size of the map and its bottom overlay room, for the zoom limits. Read before the first paint and on every change.
  const [mapSize, setMapSize] = useState<MapArea>({ width: 0, height: 0 })
  // When the hint goes from under a fitted view, the zoom limits keep the room it took, so the reader's view stays a
  // view they can zoom out to. The floor holds until Fit frames the board again, the zoom goes up to where Fit would
  // put it now, or the map changes size. From then on the lowest zoom is Fit's.
  const bottomFloor = useRef(0)
  // In the same way, when the drawer closes, the zoom limits keep the room it covered, so a view fitted beside it stays a
  // view the reader can pan and zoom from: the lowest zoom does not jump above it, and a pan does not zoom in. The floor
  // holds until the same events end the hint's floor. `drawerRoom` is the room the drawer covered at the last measure.
  const rightFloor = useRef(0)
  const drawerRoom = useRef(0)
  // The room the bottom controls took at the last measure with the drawer closed, at this size of the map. The open drawer
  // lifts the tool bar above the zoom bar, and a fit beside it asks whether the board fits the map with no drawer (`boardFitZoom`).
  const closedBottom = useRef(0)
  /** The room at the bottom with the drawer closed, while the drawer is open and that room is known and smaller. */
  const bottomOpenNow = useCallback((el: HTMLElement, bottom: number) => {
    if (coveredRight() === 0 || closedBottom.current === 0) return undefined
    const open = Math.max(closedBottom.current, overlayBottom(el))
    return open < bottom ? open : undefined
  }, [])
  // Where the camera's glide in flight is going, and the latest it arrives. A step or a zoom that comes during the glide
  // goes on from there, not from halfway. A reader who takes the camera over ends it, and so does any other move.
  const heading = useRef<{ viewport: Viewport; until: number } | undefined>(undefined)
  const measuredSize = useRef({ width: 0, height: 0 })
  /** A frame of the next layout that is wanted (`fitAfterLayout`): the layout solved when it was asked, and until when. */
  const fitPending = useRef<{ after: unknown; until: number } | undefined>(undefined)
  const solvedRef = useRef<unknown>(undefined)
  // Messages sit at the bottom right of the map, over a bar that reaches there. The toaster reads this height. The map stays
  // mounted, hidden, under the Overview, where a message sits in the corner of the window, so it is only set on the map.
  const screen = useUi((u) => u.view)
  const screenRef = useRef(screen)
  const publishToast = useCallback(() => {
    const el = mapBox.current
    const root = document.documentElement
    if (!el || screenRef.current !== 'map') return void root.style.removeProperty('--toast-bottom')
    // While the sidebar slides in, the tool bar still stands where it did. A height from that moment would make a message jump up
    // and back, and each change styles the whole page again in the middle of the slide. The map's new size says where it goes.
    if (comingSidebar() > 0) return
    root.style.setProperty('--toast-bottom', `${Math.ceil(toastPlace(el))}px`)
  }, [])
  useLayoutEffect(() => {
    screenRef.current = screen
    publishToast()
  }, [screen, publishToast])
  const measureMap = useCallback(() => {
    const el = mapBox.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const resized = r.width !== measuredSize.current.width || r.height !== measuredSize.current.height
    if (resized) {
      bottomFloor.current = 0
      rightFloor.current = 0
      closedBottom.current = 0
    }
    measuredSize.current = { width: r.width, height: r.height }
    publishToast()
    if (coveredRight() === 0) closedBottom.current = controlsBottom(el)
    // The floor keeps the most room the controls and the hint have taken. An overlay such as the walkthrough bar takes its
    // room only while it shows, so the room it leaves when it goes is free again at once.
    const floor = Math.max(controlsBottom(el), bottomFloor.current)
    bottomFloor.current = floor
    const overlay = overlayBottom(el)
    const bottom = Math.max(floor, overlay)
    const barTop = overlayTop(el)
    const playing = overlay > 0 || barTop > 0
    // A notice covers the top of the map. A frame keeps clear of it, but a notice moves the view only to uncover a card, a
    // group name or a line label of the map (`refit`).
    const top = coveredTop(el)
    // The open drawer covers the right edge. It feeds the same room, so the view is framed again beside it.
    const drawn = coveredRight()
    if (drawn > 0) rightFloor.current = 0
    // A drawer that stops covering the map because the window grew wide enough for the sidebar to sit beside it leaves no floor.
    else if (drawerRoom.current > 0 && !resized) rightFloor.current = drawerRoom.current
    drawerRoom.current = drawn
    const right = Math.max(drawn, rightFloor.current)
    const bottomOpen = bottomOpenNow(el, bottom)
    // A frame of the whole board follows the hint, which can come without changing the room of the zoom.
    const { floor: lowest } = bottomRooms(el)
    const same = (s: MapArea) =>
      s.width === r.width &&
      s.height === r.height &&
      s.top === top &&
      s.overlayTop === barTop &&
      s.bottom === bottom &&
      (s.right ?? 0) === right &&
      s.floor === lowest &&
      s.playing === playing
    setMapSize((s) =>
      same(s) && s.bottomOpen === bottomOpen
        ? s
        : { width: r.width, height: r.height, top, overlayTop: barTop, bottom, floor: lowest, right, bottomOpen, playing },
    )
  }, [publishToast, bottomOpenNow])
  useLayoutEffect(() => {
    const el = mapBox.current
    if (!el) return
    measureMap()
    const root = document.documentElement
    const leave = () => void root.style.removeProperty('--toast-bottom')
    if (typeof ResizeObserver === 'undefined') return leave
    const observer = new ResizeObserver(measureMap)
    observer.observe(el)
    // The notices float over the top of the map from outside it, and their box grows and shrinks with each notice.
    const notices = document.querySelector('[data-notices]')
    if (notices) observer.observe(notices)
    // A toolbar, the hint, or the line that says what is hidden comes or goes: they are the direct children of the map.
    const controls = el.querySelector('.react-flow')
    const changes = typeof MutationObserver === 'undefined' || !controls ? undefined : new MutationObserver(measureMap)
    if (controls) changes?.observe(controls, { childList: true })
    // An overlay over the map from outside it, such as the walkthrough bar, comes, goes, or changes height with its caption.
    const host = el.parentElement
    const overlays = new ResizeObserver(measureMap)
    // The walkthrough bar also moves from one place to another.
    const moves = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(measureMap)
    const watchOverlays = () => {
      overlays.disconnect()
      moves?.disconnect()
      if (host)
        for (const o of host.querySelectorAll('[data-covers-map]')) {
          overlays.observe(o)
          moves?.observe(o, { attributeFilter: ['data-place'] })
        }
      measureMap()
    }
    const arrivals = typeof MutationObserver === 'undefined' || !host ? undefined : new MutationObserver(watchOverlays)
    if (host) arrivals?.observe(host, { childList: true })
    watchOverlays()
    return () => {
      observer.disconnect()
      changes?.disconnect()
      overlays.disconnect()
      moves?.disconnect()
      arrivals?.disconnect()
      leave()
    }
  }, [board, measureMap])

  // The drawer opening or closing moves the toolbars and the middle of the free area, which messages follow.
  const drawerOpen = useUi((u) => u.drawer)
  useLayoutEffect(() => {
    if (mapBox.current) measureMap()
  }, [drawerOpen, measureMap])

  // The limits follow what is on the map once it is solved, never a card in hand.
  const solved = shown?.geometry.solved
  // The lines of the far view run around the outside of the cards, so a fit that lands in the far view frames them too.
  // They are solved once for each layout and shared with the far layer below.
  const bundlesFor = useCallback((rects: Readonly<Record<string, Rect>>): Bundle[] => (board ? sharedBundles(board, rects, bundleGroups(board)) : []), [board])
  const routesBox = useCallback(
    () => (solved ? union(bundlesFor(solved).flatMap((b) => b.points.map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 })))) : undefined),
    [solved, bundlesFor],
  )
  // What the open revision added, changed, and removed, until it is marked seen.
  const revision = useMemo(() => (board ? revisionMarkers(board, previousBoard, changes, { placed }) : NO_MARKS), [board, previousBoard, changes, placed])
  // The ghosts of removed parts are on the map until the revision is marked seen, so a fit frames them too.
  const ghostRects = useMemo(() => revision.ghosts.map((g) => g.rect), [revision])
  const baseBounds = useMemo(
    () => (board && solved ? contentBounds([...Object.values(solved), ...ghostRects], Object.values(groupAreas(board, solved)), marks) : undefined),
    [board, solved, ghostRects, marks],
  )
  const holding = useMemo(() => (board && solved ? holdingParts(board, solved, ghostRects, marks) : []), [board, solved, ghostRects, marks])
  // A move of the map keeps every drawing in reach, also a lone dot, which a fit leaves out.
  const reachBounds = useMemo(() => baseBounds && union([baseBounds, ...(marks ?? []).map(markBounds)]), [baseBounds, marks])
  // A fitted view stays fitted while the reader leaves it alone: a new size of the map frames the whole board again.
  // Until the reader first presses, types, or scrolls, so does any other change, such as the hint coming in, or the
  // fonts loading and the map being built again with its labels measured in them. A new revision is not part of it.
  const opening = useRef<{ board: typeof board; open: boolean }>({ board: undefined, open: false })
  // The board that the camera has framed whole. A board that has not been framed yet takes its level from the zoom alone,
  // not from the far view of the last board, so the camera's fits of it count the far-view lines only below `FAR_ENTER`.
  const framedBoard = useRef<string | undefined>(undefined)
  // The zoom below which a fit counts the lines of the far view: a map in the far view stays there up to `FAR_EXIT`.
  const below = far ? FAR_EXIT : FAR_ENTER
  const { box: routes, resolveNow } = useRouteBox(routesBox, far, mayReachFar(baseBounds, mapSize, below), board)
  const bounds = useMemo(() => fitBounds(baseBounds, () => routes, mapSize, below), [baseBounds, routes, mapSize, below])
  const limits = useMemo(() => zoomLimits(bounds, mapSize, below, reachBounds), [bounds, mapSize, below, reachBounds])
  const holdingRef = useRef(holding)
  const boundsRef = useRef(bounds)
  const baseBoundsRef = useRef(baseBounds)
  const reachBoundsRef = useRef(reachBounds)
  const resolveNowRef = useRef(resolveNow)
  useLayoutEffect(() => {
    solvedRef.current = solved
    holdingRef.current = holding
    boundsRef.current = bounds
    baseBoundsRef.current = baseBounds
    reachBoundsRef.current = reachBounds
    resolveNowRef.current = resolveNow
  })
  // What drawings can touch, as drawn now, for the feedback. Filled in below, once the map is built.
  const sceneRef = useRef<Scene>({ rects: {}, lines: new Map() })
  // A reader who drags the map takes the camera over, so a glide in flight is going nowhere any more. The wheel and a
  // pinch move the camera themselves (`WheelZoom`), which ends the glide the same way.
  const onMoveStart = useCallback((event: MouseEvent | TouchEvent | null) => {
    if (event) heading.current = undefined
  }, [])
  // A glide that lands is over: the camera is where it was going.
  const onMoveEnd = useCallback((_event: MouseEvent | TouchEvent | null, at: Viewport) => {
    const going = heading.current
    if (going && Math.abs(at.x - going.viewport.x) <= 1 && Math.abs(at.y - going.viewport.y) <= 1 && Math.abs(at.zoom - going.viewport.zoom) <= 1e-3)
      heading.current = undefined
  }, [])
  const camera = useMemo<CameraApi>(() => {
    // The one movement of the wheel, the zoom buttons, the keys and the fit.
    const lead = createRide()
    const size: CameraApi['size'] = () => {
      const el = mapBox.current
      const r = el?.getBoundingClientRect()
      if (!el) return { width: 0, height: 0, top: 0 }
      const rooms = bottomRooms(el)
      const barTop = overlayTop(el)
      const playing = overlayBottom(el) > 0 || barTop > 0
      return {
        width: Math.max(0, (r?.width ?? 0) - comingSidebar()),
        height: r?.height ?? 0,
        top: coveredTop(el),
        overlayTop: barTop,
        ...rooms,
        right: coveredRight(),
        bottomOpen: bottomOpenNow(el, rooms.bottom),
        playing,
      }
    }
    // The room the zoom limits are worked out in: the map, with the most room the bottom controls have taken, and the room
    // of a drawer that closed while its floor holds.
    const limitRoom = () => {
      const room = size()
      return {
        ...room,
        bottom: Math.max(room.bottom ?? 0, bottomFloor.current),
        right: Math.max(room.right ?? 0, rightFloor.current),
      }
    }
    const belowNow = () => (farRef.current && framedBoard.current === viewRef.current?.board.id ? FAR_EXIT : FAR_ENTER)
    const current = (): Limits => zoomLimits(boundsRef.current, limitRoom(), belowNow(), reachBoundsRef.current)
    // The limits with the far-view lines solved now, if the last layout's are still waiting for the browser to be idle.
    // Fit, zooming out, and the wheel ask for these. A card dropped off screen does not, so a drop never solves lines.
    const fresh = (): Limits =>
      zoomLimits(fitBounds(baseBoundsRef.current, resolveNowRef.current, limitRoom(), belowNow()), limitRoom(), belowNow(), reachBoundsRef.current)
    // Fit's lowest zoom now, without the room the hint or a closed drawer took.
    const liveFit = () => zoomLimits(fitBounds(baseBoundsRef.current, resolveNowRef.current, size(), belowNow()), size(), belowNow()).minZoom
    /** Drops the room of the hint and of a closed drawer from the zoom limits, so they agree with Fit again. */
    const release = () => {
      if (bottomFloor.current === 0 && rightFloor.current === 0) return
      bottomFloor.current = 0
      rightFloor.current = 0
      measureMap()
    }
    const headingNow = (): Viewport | undefined => {
      const going = heading.current
      return lead.goal() ?? (going && performance.now() < going.until ? going.viewport : undefined)
    }
    const place = (viewport: Viewport, duration = 0, limits: Limits = current()) => {
      const flow = flowRef.current
      if (!flow) return viewport
      const next = clampViewport(viewport, limits, size())
      const along = gliding.current
      const time = along ? along.duration : duration
      // A glide that replaces one in flight starts at the speed the camera already has, so it eases out only.
      const retarget = time > 0 && headingNow() !== undefined
      heading.current = time > 0 ? { viewport: next, until: performance.now() + time + HEADING_SLACK_MS } : undefined
      const path = along ? { ease: along.ease, straight: true } : retarget ? { ease: easeOutCubic } : undefined
      lead.stop()
      return moveCamera(flow, next, limits, size(), time, path)
    }
    // The last frame of the whole board: how it was framed, where it went, and the room it was framed in. Any other
    // move of the camera ends it. While it holds, the view is fitted, and a new size of the map frames the whole board
    // again. While the board is still opening, so does any change: the hint coming in, or the map built again.
    const last: {
      fitted?:
        | { options: Frame; at: Viewport; room: ReturnType<typeof size>; board: string | undefined; content: string; banner: number; held?: boolean }
        | undefined
    } = {}
    const near = (a: Viewport, b: Viewport) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.zoom - b.zoom) <= 1e-3
    // The room that notices cover at the top does not count: a view framed under a notice stays where it is when the notice
    // goes, and a notice does not move it but to uncover the map (`refit`). A frame made for another reason still keeps
    // clear of the notice, because it reads the room as it is then. The room at the bottom does not count either: dismissing
    // the hint keeps the view where it is.
    const sameSize = (a: ReturnType<typeof size>, b: ReturnType<typeof size>) =>
      Math.round(a.width) === Math.round(b.width) && Math.round(a.height) === Math.round(b.height)
    // What a frame of the whole board is made from, besides the room: the boxes of the cards and the threshold of the far view.
    const contentKey = () => JSON.stringify([baseBoundsRef.current, belowNow()])
    // Only a notice changed since the frame: the room is the same but for the top, and the board is drawn the same.
    const onlyNotice = (a: ReturnType<typeof size>, b: ReturnType<typeof size>) =>
      sameSize(a, b) &&
      Math.round(a.bottom ?? 0) === Math.round(b.bottom ?? 0) &&
      Math.round(a.floor ?? 0) === Math.round(b.floor ?? 0) &&
      Math.round(a.right ?? 0) === Math.round(b.right ?? 0)
    /** A zoom that Fit reaches too needs the room of the hint and of a closed drawer no longer. */
    const roomFor = (zoom: number) => {
      if ((bottomFloor.current > 0 || rightFloor.current > 0) && zoom >= liveFit() - 1e-6) release()
    }
    const moveIn = (viewport: Viewport, duration: number, within?: Rect, limits?: Limits) => {
      last.fitted = undefined
      roomFor(viewport.zoom)
      const now = limits ?? current()
      return place(viewport, duration, within ? { ...now, board: union([now.board, within]) ?? within } : now)
    }
    const move: CameraApi['move'] = (viewport, duration = 0, within) => moveIn(viewport, duration, within)
    const zoomAt: CameraApi['zoomAt'] = (zoom, point) => {
      const view = flowRef.current?.getViewport() ?? { x: 0, y: 0, zoom: 1 }
      return moveIn(zoomAround(view, zoom, point), 0, undefined, zoom < view.zoom ? fresh() : current())
    }
    const glide: CameraApi['glide'] = (duration, ease, run) => {
      // A map that has its new size already gives up the room that its old size kept.
      measureMap()
      gliding.current = { duration, ease }
      try {
        run()
      } finally {
        gliding.current = undefined
      }
    }
    const pull: CameraApi['pull'] = (viewport, duration = 0) => {
      const fitted = last.fitted
      const was = fitted && flowRef.current ? near(headingNow() ?? flowRef.current.getViewport(), fitted.at) : false
      const at = moveIn(viewport, duration)
      if (fitted && was) last.fitted = { ...fitted, at }
      return at
    }
    /** The limits a frame works in and the viewport it lands on, once the hint's room is dropped. Moves nothing. */
    const framing = (options: Frame) => {
      const below = options.fromNear ? FAR_ENTER : belowNow()
      const room = size()
      const free = { ...room, bottom: room.bottom ?? 0 }
      const bounds = options.box ? boundsRef.current : fitBounds(baseBoundsRef.current, resolveNowRef.current, free, below)
      const limits = zoomLimits(bounds, free, below, reachBoundsRef.current)
      // A frame of the whole board keeps the near view while the board still fits it. A frame of a part keeps its full room.
      const framed: Frame = options.box ? options : { ...options, holdNear: below === FAR_ENTER }
      return { limits, room, viewport: frameViewport(limits, room, framed) }
    }
    const fittedAt = (options: Frame, at: Viewport, room: ReturnType<typeof size>) => ({
      options,
      at,
      room,
      board: viewRef.current?.board.id,
      content: contentKey(),
      banner: revisionBannerBottom(),
    })
    const frame: CameraApi['frame'] = (options = {}, duration = 0) => {
      release()
      const { limits, room, viewport } = framing(options)
      const at = place(viewport, duration, limits)
      if (!options.box) framedBoard.current = viewRef.current?.board.id
      last.fitted = options.box ? undefined : fittedAt(options, at, room)
      return at
    }
    const ride: CameraApi['ride'] = (to, how) => {
      const flow = flowRef.current
      if (!flow) return
      const view = flow.getViewport()
      heading.current = undefined
      if (to === 'fit') {
        release()
        const { limits, room, viewport } = framing({})
        const at = clampViewport(viewport, limits, room)
        lead.go(flow, at, () => frame(), how)
        framedBoard.current = viewRef.current?.board.id
        last.fitted = fittedAt({}, at, room)
        return
      }
      roomFor(to.zoom)
      const limits = to.zoom < view.zoom ? fresh() : current()
      const goal = clampViewport(to, limits, size())
      last.fitted = undefined
      lead.go(flow, goal, () => moveIn(goal, 0, undefined, limits), how)
    }
    const preview: CameraApi['preview'] = (options = {}) => {
      const { limits, room, viewport } = framing(options)
      return clampViewport(viewport, limits, room)
    }
    const show: CameraApi['show'] = (box, { padding = 0.25, maxZoom = 1 } = {}) => {
      const flow = flowRef.current
      if (!flow) return false
      const area = size()
      if (boxInView(flow.getViewport(), area, box)) return false
      release()
      last.fitted = undefined
      place(frameViewport(current(), area, { box, padding, maxZoom }))
      return true
    }
    const refit: CameraApi['refit'] = (opening = false) => {
      const flow = flowRef.current
      const fitted = last.fitted
      // A fit of another board is not this one's: the new board makes its own first frame.
      if (!fitted || fitted.held || !flow || fitted.board !== viewRef.current?.board.id) return undefined
      // A view somewhere else, set without the camera or still gliding to the fit, is not fitted now. A sidebar that turns
      // round finds the view on its way to the fit.
      if (!near(((gliding.current || lead.goal()) && headingNow()) || flow.getViewport(), fitted.at)) return undefined
      // A movement on its way to the fit goes on to the new one. A panel that glides takes the map with it instead.
      const again = () => (lead.goal() && !gliding.current ? ride('fit') : frame(fitted.options))
      // A card in hand stays under the pointer: the view is not moved under it.
      if (hold.current) return 'kept'
      // The revision banner that comes or grows, or a revision that lands under it, frames the board once below it, when it
      // covers a card, a group name or a line label (D273). Any other notice alone never moves the view, not even while the
      // board is still opening.
      const bottom = revisionBannerBottom()
      const grew = bottom > fitted.banner || (bottom > 0 && fitted.content !== contentKey())
      fitted.banner = bottom
      const el = mapBox.current
      if (grew && el && bannerCover(el)) {
        // A frame that would take the near view into the far view is not worth it: the cover is accepted there.
        if (flow.getViewport().zoom >= FAR_ENTER - 1e-6 && preview(fitted.options).zoom < FAR_ENTER - 1e-6) {
          fitted.content = contentKey()
          return 'kept'
        }
        again()
        return 'framed'
      }
      if (onlyNotice(size(), fitted.room) && fitted.content === contentKey()) return 'kept'
      // A new room for the drawer alone moves nothing here. `Camera` answers a panel that closes.
      if (!opening && sameSize(size(), fitted.room)) return 'kept'
      again()
      return 'framed'
    }
    const now = (): Viewport => headingNow() ?? flowRef.current?.getViewport() ?? { x: 0, y: 0, zoom: 1 }
    /** Whether the view is where the last fit of this board, and the moves that keep it fitted, left it or lead it. */
    const unmoved = () => {
      const { fitted } = last
      return fitted !== undefined && flowRef.current !== null && fitted.board === viewRef.current?.board.id && near(now(), fitted.at)
    }
    const zoom: CameraApi['zoom'] = (command, animate = false, held = false) => {
      const glides = animate && !prefersStillness()
      const box = size()
      // The zoom buttons and keys keep the middle of the uncovered rectangle still, which the drawer and the bottom controls shrink.
      const middle = uncoveredMiddle(box)
      const limits = command === 'fit' || command === 'out' ? fresh() : current()
      // At either end of the zoom there is nothing further. Fit would zoom in where the hint's room is still kept.
      if (command === 'out' && now().zoom <= limits.minZoom + 1e-6) return
      if (command === 'in' && now().zoom >= limits.maxZoom - 1e-6) return
      const flow = flowRef.current
      if (held && glides && flow && (command === 'in' || command === 'out')) {
        const end = command === 'in' ? limits.maxZoom : limits.minZoom
        // Zoomed all the way out, the whole board is in view.
        const atEnd = () => ride(command === 'out' ? 'fit' : zoomAround(flow.getViewport(), end, middle))
        lead.hold(flow, command === 'in' ? 1 : -1, middle, end, atEnd, ride)
        return
      }
      const step = stepZoom(now().zoom, command === 'in' ? 1 : -1, limits)
      // Zoomed all the way out, the whole board is in view, wherever the view was before.
      if (command === 'fit' || (command === 'out' && step <= limits.minZoom + 1e-6)) {
        if (glides) ride('fit')
        else frame()
      } else {
        const goal = zoomAround(now(), command === 'reset' ? 1 : step, middle)
        if (glides) ride(goal)
        else moveIn(goal, 0, undefined, limits)
      }
    }
    const rectOf = (id: string) => viewRef.current?.rects[id]
    return {
      limits: fresh,
      size,
      inside: (viewport) => backInLimits(viewport, current(), size()),
      move,
      zoomAt,
      ride,
      riding: lead.goal,
      halt: lead.stop,
      glide,
      pull,
      frame,
      preview,
      heading: headingNow,
      show,
      refit,
      fitAfterLayout: () => {
        fitPending.current = { after: solvedRef.current, until: performance.now() + FIT_WAIT_MS }
      },
      zoom,
      rectOf,
      unmoved,
      edgePan: (press, at, follow) => {
        const flow = flowRef.current
        const el = mapBox.current
        if (!flow || !el) return { moved: () => false, end: () => {} }
        const was = { view: flow.getViewport(), fitted: last.fitted }
        const parts = holdingRef.current
        const area = size()
        let moved = false
        let limits: { zoom: number; limit: ReturnType<typeof dragLimits> } | undefined
        // As the reader's own drag of the map does, it stops where `dragLimits` says and asks no other limit.
        const put = (view: Viewport) => {
          lead.stop()
          heading.current = undefined
          moveCamera(flow, view, NO_LIMITS, area)
        }
        const stop = followEdge({
          press,
          at,
          follow,
          box: () => {
            const r = el.getBoundingClientRect()
            return { left: r.left, right: r.right - coveredRight(), top: r.top + coveredTop(el), bottom: r.bottom - overlayBottom(el) }
          },
          pan: (by) => {
            const view = flow.getViewport()
            if (limits?.zoom !== view.zoom) limits = { zoom: view.zoom, limit: dragLimits(parts, view.zoom, area) }
            const to = dragStep(view, { x: view.x + by.x, y: view.y + by.y }, Infinity, limits.limit)
            if (Math.hypot(to.x - view.x, to.y - view.y) < 1e-3) return false
            moved = true
            // A map that the reader pushed along is not framed again behind their back.
            last.fitted = undefined
            put(to)
            return true
          },
        })
        return {
          moved: () => moved,
          end: (putBack) => {
            stop()
            if (!putBack || !moved) return
            put(was.view)
            last.fitted = was.fitted
          },
        }
      },
      carry: () => {
        const { fitted } = last
        const kept = unmoved()
        const before = flowRef.current?.getViewport()
        return () => {
          const at = flowRef.current?.getViewport()
          if (!kept || !fitted || last.fitted !== fitted || !before || !at || near(before, at)) return
          heading.current = undefined
          fitted.at = at
        }
      },
      stopGlide: () => {
        const flow = flowRef.current
        if (!flow || !last.fitted || !headingNow() || !unmoved()) return false
        const at = flow.getViewport()
        lead.stop()
        heading.current = undefined
        moveCamera(flow, at, NO_LIMITS, size())
        last.fitted.at = at
        return true
      },
      stay: (floor = 0) => {
        if (last.fitted) last.fitted.held = true
        if (floor <= 0) return
        // The new size is read first, so the floor is not taken for the room of the old one.
        measureMap()
        rightFloor.current = floor
        measureMap()
      },
      boxOf: (s) => {
        const { board: shown, layer } = store.getState()
        if (!shown || s.type === 'board') return undefined
        if (s.type === 'component') return rectOf(s.id)
        if (s.type === 'bundle') return boundsOf([blockRect(shown, rectOf, s.a), blockRect(shown, rectOf, s.b)])
        if (s.type === 'group') return blockRect(shown, rectOf, `group:${s.id}`)
        if (s.type === 'relationship') {
          const r = shown.relationships.find((x) => x.id === s.id)
          return r && boundsOf([rectOf(r.from), rectOf(r.to)])
        }
        const m = layer?.marks.find((x) => x.id === s.id)
        return m && markBounds(m)
      },
      moveMode: () => startMoveRef.current(),
      scene: () => sceneRef.current,
    }
  }, [measureMap, bottomOpenNow, store])
  const boardId = board?.id
  useLayoutEffect(() => {
    opening.current = { board, open: true }
    bottomFloor.current = 0
    rightFloor.current = 0
    const end = () => {
      opening.current.open = false
    }
    const events = ['pointerdown', 'keydown', 'wheel'] as const
    for (const type of events) window.addEventListener(type, end, { capture: true, passive: true })
    return () => {
      for (const type of events) window.removeEventListener(type, end, { capture: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new board starts an opening, not a new revision of the one that is open
  }, [boardId])
  // A card that another window moves must not move the view, also when nobody has touched it yet.
  const cameBefore = useRef(cameIn)
  useLayoutEffect(() => {
    if (cameIn && !cameBefore.current) opening.current.open = false
    cameBefore.current = cameIn
  }, [cameIn])
  /**
   * Whether the board is still opening: the reader has not pressed, typed, or scrolled, and no new revision or work of
   * another window came.
   */
  const stillOpening = useCallback(() => opening.current.open && opening.current.board === board, [board])
  useEffect(() => {
    // Moving the view under a held card would move it away from the pointer. The resize waits for the drop (`Camera`).
    if (hold.current) return
    camera.refit(stillOpening())
  }, [mapSize, stillOpening, camera])
  // A revision with no room for a new part in its group arrives tidied. The board is framed whole, and the toast says why
  // and offers the still layout back. It closes once history moves.
  const roomMade = useAppStore((s) => s.roomMade)
  const toldFor = useRef(board)
  useEffect(() => {
    if (toldFor.current === board) return
    toldFor.current = board
    if (!roomMade) return
    camera.zoom('fit')
    // A frame later, so it comes once the new board is drawn.
    const frame = window.requestAnimationFrame(() => deletedToast('Layout tidied for new parts', dispatch, store, () => camera.fitAfterLayout()))
    return () => window.cancelAnimationFrame(frame)
  }, [board, roomMade, camera, dispatch, store])
  const framedFor = useRef(board)
  useEffect(() => {
    const arrived = framedFor.current !== board
    framedFor.current = board
    // A layout asked to be framed once it is drawn, such as Tidy layout. A request no layout answered soon is dropped.
    const pending = fitPending.current
    if (pending && performance.now() > pending.until) fitPending.current = undefined
    else if (pending && baseBounds && solved !== pending.after) {
      fitPending.current = undefined
      camera.zoom('fit')
      return
    }
    if (camera.refit(stillOpening()) !== 'kept' || !arrived || !baseBounds) return
    // A view the reader left fitted stays fitted when a revision brings a part or a ghost in beyond it: the whole board
    // is framed again, so nothing new lands out of sight. A view the reader moved is left where it is.
    const flow = flowRef.current
    if (!flow) return
    const { x, y, zoom } = flow.getViewport()
    const room = camera.size()
    const b = baseBounds
    const out = b.x * zoom + x < -1 || b.y * zoom + y < -1 || (b.x + b.width) * zoom + x > room.width + 1 || (b.y + b.height) * zoom + y > freeBottom(room) + 1
    if (out) camera.zoom('fit')
  }, [board, solved, baseBounds, stillOpening, camera])
  const slot = useContext(CameraSlotContext)
  useEffect(() => {
    slot.set(camera)
    return () => {
      if (slot.get() === camera) slot.set(undefined)
    }
  }, [slot, camera])
  const rectOf = camera.rectOf
  const placesNow = useCallback(() => viewRef.current?.rects ?? {}, [])

  // A thing that is chosen puts the walkthrough aside, so the map never lights both.
  const playingNow = playingOf({ selection, walkthrough })
  const step = useMemo(() => currentStep({ board, walkthrough: playingNow }), [board, playingNow])
  useEffect(() => {
    viewRef.current = shown
    playing.current = step !== undefined
  })
  const cardRects = shown?.rects
  const stepRects = useMemo(() => (step?.focusParts ?? []).map((id) => cardRects?.[id]).filter((r) => r !== undefined), [step, cardRects])
  const noteCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of notes ?? []) {
      if (n.target.type === 'component') counts.set(n.target.id, (counts.get(n.target.id) ?? 0) + 1)
    }
    return counts
  }, [notes])
  const noteStates = useMemo(
    () => (board && notes && answers ? partStates(board, { notes, answers, kept: kept ?? [], sent }) : new Map<string, { state: ItemState; count: number }>()),
    [board, notes, answers, kept, sent],
  )
  const held = interaction && heldOf(interaction)
  const rectsNow = shown?.rects
  const geometryNow = shown?.geometry
  /** What a revision that has just arrived brings in. It comes in once, where it lands, and never again on a later render. */
  const [arriving, setArriving] = useState<ReadonlySet<string>>(NO_ARRIVALS)
  const [arrivedFor, setArrivedFor] = useState(board)
  if (arrivedFor !== board) {
    setArrivedFor(board)
    const ids = [...revision.parts.keys(), ...revision.lines.keys(), ...revision.ghosts.map((g) => g.id)]
    if (ids.length > 0 && !prefersStillness()) setArriving(new Set(ids))
  }
  useEffect(() => {
    if (arriving === NO_ARRIVALS) return
    const timer = window.setTimeout(() => setArriving(NO_ARRIVALS), ARRIVE_MS)
    return () => window.clearTimeout(timer)
  }, [arriving])
  const graph = useMemo(
    () =>
      board && rectsNow && geometryNow
        ? assembleGraph(board, rectsNow, geometryNow, selection, step?.lit, noteCounts, cache, held, pushed, far, noteStates, revision, arriving)
        : undefined,
    [board, rectsNow, geometryNow, held, selection, step, noteCounts, noteStates, cache, pushed, far, revision, arriving],
  )

  // What drawings can touch: every card, and every connection's drawn line.
  const scene = useMemo<Scene>(() => {
    const lines = new Map<string, readonly Point[]>()
    for (const r of board?.relationships ?? []) {
      const shape = geometryNow?.edges.get(r.id)
      if (shape) lines.set(r.id, shape.points)
    }
    return { rects: rectsNow ?? {}, lines }
  }, [board, rectsNow, geometryNow])
  useLayoutEffect(() => {
    sceneRef.current = scene
  })
  // The bundled lines are solved once for each layout of the cards, and only while the far view shows. A card in hand
  // leaves the last ones where they are until the build that follows the drop.
  /** What an arrow of the user can stick to, where it is drawn now. */
  const boxes = useMemo<Boxes>(
    () => ({
      component: rectsNow ?? {},
      group: Object.fromEntries((geometryNow?.groups ?? []).map(({ id, x, y, width, height }) => [id, { x, y, width, height }])),
    }),
    [rectsNow, geometryNow],
  )
  const solvedRects = geometryNow?.solved
  const solvedBundles = useMemo(() => (far && solvedRects ? bundlesFor(solvedRects) : []), [far, solvedRects, bundlesFor])
  // While blocks are in hand, or the build after a drop has not landed, the lines that join a block that moved are joined to it
  // where it is now. The lines of the other blocks are the same objects.
  const bundles = useMemo(() => {
    if (!board || !solvedRects || !rectsNow || solvedBundles.length === 0 || sameRects(solvedRects, rectsNow)) return solvedBundles
    return carryBundles(solvedBundles, blocksOf(board, solvedRects), blocksOf(board, rectsNow), ROUTE_SHRINK)
  }, [board, solvedBundles, solvedRects, rectsNow])
  const farGroups = useMemo<FarGroup[]>(
    () =>
      far && board && geometryNow
        ? geometryNow.groups.map((g) => ({ id: g.id, label: g.label, count: board.components.filter((c) => c.group === g.id).length, area: g }))
        : [],
    [far, board, geometryNow],
  )
  const farTiles = useMemo(
    () =>
      far && board && rectsNow
        ? board.components.flatMap((c) => {
            const rect = rectsNow[c.id]
            return rect ? [{ ...rect, label: c.label }] : []
          })
        : [],
    [far, board, rectsNow],
  )
  const selectedPart = selection?.type === 'component' ? selection.id : undefined
  // What the step lights: the parts it names and both ends of the connections it follows. The far layer and the card lighting agree on it.
  const stepParts = step?.lit
  // The tiles whose name tag stays up in the far view: the selected part, and every part a walkthrough step lights.
  const farLit = useMemo<FarLit[]>(
    () =>
      far && board && rectsNow
        ? board.components.flatMap((c) => {
            const rect = rectsNow[c.id]
            const step = stepParts?.has(c.id) === true
            const selected = c.id === selectedPart
            // The tag of a part that the revision marked says the word too, so its room is measured with it.
            const mark = revision.parts.get(c.id)
            const label = mark ? `${c.label}, ${REVISION_WORDS[mark.kind]}` : c.label
            // A selected tile shows its tag even where the step lights it, so the group names keep clear of it.
            return rect && (selected || step) ? [{ rect, label, step: step && !selected }] : []
          })
        : [],
    [far, board, rectsNow, selectedPart, stepParts, revision],
  )
  const spotlit = !step && held === undefined && (selection?.type === 'component' || selection?.type === 'relationship' || selection?.type === 'bundle')
  /** Frames a group, at a zoom where its cards show their text. */
  const pickGroup = useCallback(
    (id: string) => {
      const current = viewRef.current
      const area = current ? groupAreas(current.board, current.rects)[id] : undefined
      const first = current?.board.components.find((c) => c.group === id)
      if (first && farRef.current) focusAfterPick.current = first.id
      if (!area) return
      frameArea(camera, area)
    },
    [camera],
  )
  /** Focus reaches only what shows: a box's name that the keys land on beside the map is panned into view. */
  const showName = useCallback(
    (name: Element) => {
      const flow = flowRef.current
      const map = mapBox.current?.getBoundingClientRect()
      if (!flow || !map) return
      const { x, y, zoom } = flow.getViewport()
      const r = name.getBoundingClientRect()
      const at = { x: (r.left - map.left - x) / zoom, y: (r.top - map.top - y) / zoom, width: r.width / zoom, height: r.height / zoom }
      const next = viewportShowing(camera.heading() ?? flow.getViewport(), camera.size(), at)
      // The app follows the keys here, so a fitted view stays fitted.
      if (next) camera.pull(next)
    },
    [camera],
  )
  /** Chooses a box, with its page in the panel. From far away the map also zooms to it, in the room that the panel leaves. */
  const chooseGroup = useCallback(
    (id: string) => {
      dispatch({ type: 'select', selection: { type: 'group', id } })
      uiApi.openByItself()
      if (farRef.current) requestAnimationFrame(() => pickGroup(id))
    },
    [dispatch, pickGroup, uiApi],
  )
  /** The two ends of the selected bundle. One array for as long as the selection stands, so the far layer's memo holds. */
  const selectedEnds = useMemo(() => (selection?.type === 'bundle' ? [selection.a, selection.b] : undefined), [selection])
  /** The parts a selected bundle's connections touch, lifted like a spotlighted card. One rule, so the map does not render again. */
  const bundleLift = useMemo(() => {
    if (selection?.type !== 'bundle' || !board || step) return ''
    const pair = bundleGroups(board).find((p) => p.a === selection.a && p.b === selection.b)
    const ids = new Set(pair?.connectionIds)
    const parts = new Set<string>()
    for (const c of board.relationships) if (ids.has(c.id)) parts.add(c.from).add(c.to)
    return parts.size > 0 ? partRules([...parts]) : ''
  }, [selection, board, step])
  /** How a bundle reads, for its tag and its button. */
  const describeBundle = useCallback(
    (b: Bundle): BundleWords =>
      board ? bundleWords(board, b) : { first: '', second: '', way: 'both', label: '', planned: false, title: '', tag: '', spoken: '' },
    [board],
  )
  // A walkthrough shows the map as it is.
  const activeTool = step ? 'select' : tool
  /** A bundle opens as a bundle, and one that holds a single connection opens that connection, at a zoom where it reads. */
  const openBundle = useCallback(
    (b: Bundle) => {
      if (!board) return
      const only = b.count === 1 ? board.relationships.find((c) => c.id === b.connectionIds[0]) : undefined
      const selection = only ? ({ type: 'relationship', id: only.id } as const) : bundleSelection(b.a, b.b)
      dispatch({ type: 'select', selection })
      uiApi.openByItself()
      if (only) requestAnimationFrame(() => frameConnection(camera, camera.rectOf(only.from), camera.rectOf(only.to)))
    },
    [board, dispatch, camera, uiApi],
  )
  const lineCount = board?.relationships.length ?? 0
  const crowded = lineCount > CROWDED_LINES || (board !== undefined && lineCount > board.components.length * CROWDED_RATIO)
  const heldBackLabels = useMemo(() => {
    if (!geometryNow) return 0
    let count = 0
    for (const shape of geometryNow.edges.values()) {
      if (shape.labelHidden) count++
    }
    return count
  }, [geometryNow])
  // How many labels are left out at each label step because they have no room there.
  const noRoomAt = useMemo(() => {
    const counts = new Map<number, number>()
    for (const steps of geometryNow?.noRoom?.values() ?? []) {
      for (const step of steps.split(' ')) if (step !== '') counts.set(Number(step), (counts.get(Number(step)) ?? 0) + 1)
    }
    return counts
  }, [geometryNow])

  // The full build comes after the drop.
  const waiting = interaction !== undefined && !isHolding(interaction) && interaction.work.mode === 'settling'
  useEffect(() => {
    if (!waiting) return
    return afterPaint(() => setView((v) => (v ? { ...v, interaction: next(v.interaction, { type: 'settleDue' }) } : v)))
  }, [interaction, waiting])
  // The lines stay hidden while the build runs. A card picked up meanwhile, or any other change, cancels it.
  const solving = interaction !== undefined && !isHolding(interaction) && interaction.work.mode === 'solving'
  useEffect(() => {
    const current = viewRef.current
    if (!solving || !current) return
    return solveInSlices(current, reusesLines(current.interaction), farRef.current, (geometry) =>
      setView((v) => {
        if (!v || v.rects !== current.rects || v.geometry !== current.geometry) return v
        const interaction = next(v.interaction, { type: 'solved' })
        return interaction === v.interaction ? v : { ...v, geometry, interaction, dropped: undefined }
      }),
    )
  }, [interaction, solving])

  /** Puts the cards in hand back where they were. The pointer may still be down: its moves are ignored until the release. */
  const cancelHold = useCallback(() => {
    const held = hold.current
    if (!held || held.cancelled) return
    held.cancelled = true
    held.pan?.end(true)
    guides.current?.hide()
    setView((v) => (v && isHolding(v.interaction) ? putBack(v, held) : v))
  }, [])

  // Tools come back to Select when a walkthrough starts.
  useEffect(() => {
    if (walkthrough && chosenTool !== 'select') uiApi.setTool('select')
  }, [walkthrough, chosenTool, uiApi])

  // A map that goes away with cards in hand holds nothing any more.
  useEffect(
    () => () => {
      hold.current?.release()
      hold.current?.pan?.end()
    },
    [],
  )

  /** Picks cards up: remembers the map for Escape, and the other cards in view for the guides. Returns the hold. */
  const pickUp = useCallback(
    (ids: readonly string[], kind: Hold['kind'], group?: string, cancel: () => void = cancelHold) => {
      const before = viewRef.current
      if (!before) return
      const flow = flowRef.current
      const viewport = flow?.getViewport() ?? { x: 0, y: 0, zoom: 1 }
      const size = camera.size()
      const held: Hold = {
        ids,
        kind,
        before,
        cancelled: false,
        release: takeInHand(cancel),
        targets: targetsIn(before.rects, ids, viewport, size),
        reach: SNAP_PX / viewport.zoom,
        ...(group ? { group } : {}),
      }
      hold.current = held
      pointing.clear(true)
      setView((v) => (v ? { ...v, interaction: next(v.interaction, { type: 'pickUp', ids, kind }), dropped: undefined } : v))
      return held
    },
    [camera, cancelHold, pointing],
  )

  /** Lets go of the cards in hand. Returns the hold, unless Escape cancelled it. */
  const letGo = useCallback((): Hold | undefined => {
    const held = hold.current
    hold.current = undefined
    held?.release()
    held?.pan?.end()
    guides.current?.hide()
    const dropped = held && !held.cancelled ? held : undefined
    setView((v) => (v ? { ...v, interaction: next(v.interaction, { type: 'release' }), dropped } : v))
    return dropped
  }, [])

  // A card that went while it was in hand, such as a part that another window deleted, is in no hand any more.
  useLayoutEffect(() => {
    if (shown && hold.current && !hold.current.ids.every((id) => shown.rects[id])) letGo()
  }, [shown, letGo])

  /** A card just dropped, whose view must show it once the pan limits include it. */
  const dropShown = useRef<{ id: string; at: Point } | undefined>(undefined)

  /** Takes the card in hand to a place. It lines up with its neighbors on the way. */
  const dragTo = useCallback((id: string, position: Point) => {
    const held = hold.current
    const rect = viewRef.current?.rects[id]
    if (!held || held.cancelled || !rect) return
    const lined = held.targets.move({ ...rect, ...position }, held.reach)
    guides.current?.show(lined.vertical, lined.horizontal)
    setView((v) => (v ? changed(v, id, { ...rect, x: Math.round(lined.x), y: Math.round(lined.y) }, { type: 'move' }, held) : v))
  }, [])

  const onNodesChange = useCallback(
    (changes: NodeChangeset) => {
      for (const change of changes) {
        if (!('id' in change) || change.id.startsWith('group:')) continue
        if (change.type === 'position' && change.position) {
          const { id, position } = change
          const held = hold.current
          if (held?.kind === 'resize') continue
          // A drag saves once, when the card is dropped. The change that React Flow sends as it ends a drag only repeats its
          // last place, from before the map moved along.
          if (change.dragging !== false) dragTo(id, position)
        } else if (change.type === 'dimensions' && change.resizing !== undefined && change.dimensions) {
          const { id } = change
          if (change.resizing) {
            if (!hold.current) pickUp([id], 'resize')
            const held = hold.current
            const rect = viewRef.current?.rects[id]
            if (!held || held.cancelled || !held.ids.includes(id) || !rect) continue
            const raw = {
              width: clampTo(change.dimensions.width, CARD_MIN.width, CARD_MAX.width),
              height: clampTo(change.dimensions.height, CARD_MIN.height, CARD_MAX.height),
            }
            // An edge that lines up with a neighbor wins over the 8 px grid.
            const lined = held.targets.resize({ ...rect, ...raw }, held.reach)
            const size: Size = {
              width: clampTo(lined.vertical ? Math.round(lined.width) : snap(raw.width), CARD_MIN.width, CARD_MAX.width),
              height: clampTo(lined.horizontal ? Math.round(lined.height) : snap(raw.height), CARD_MIN.height, CARD_MAX.height),
            }
            guides.current?.show(lined.vertical, lined.horizontal)
            setView((v) => (v ? changed(v, id, { ...rect, ...size }, { type: 'move' }) : v))
          } else if (hold.current?.kind === 'resize') {
            const held = letGo()
            const current = viewRef.current
            const rect = current?.rects[id]
            if (!held || !current || !rect) continue
            // The cards that the resized card now covers move out of its way, and then the groups move apart.
            const aside = settleMoves(current.board, current.rects, [id])
            dispatch({ type: 'cardResized', id, size: { width: rect.width, height: rect.height }, positions: aside })
            showPushed(Object.keys(aside))
          }
        } else if (change.type === 'select' && change.selected) {
          // While a step shows, picking up a card must not change what the panel shows. A click still does, and so does Enter.
          if (playing.current && !lastInputWasKeyboard()) continue
          pickedOnMap.current = change.id
          // Picking a card up to drag it must not open the panel. A click opens it (`onNodeClick`), and Enter at once.
          if (!lastInputWasKeyboard()) selectQuietly('component', change.id)
          dispatch({ type: 'select', selection: { type: 'component', id: change.id } })
        }
      }
    },
    [dispatch, pickUp, letGo, showPushed, dragTo],
  )

  const onDragStart = useCallback(
    (event: unknown, node: { id: string }) => {
      const held = pickUp([node.id], 'drag')
      const flow = flowRef.current
      const rect = viewRef.current?.rects[node.id]
      const { clientX: x, clientY: y } = event as MouseEvent
      if (!held || !flow || !rect || typeof x !== 'number') return
      // React Flow counts the drag from this event too, so both put the card at the same place.
      const from = flow.screenToFlowPosition({ x, y })
      held.pan = camera.edgePan(pressedAt.current, { x, y }, (pointer) => {
        const to = flow.screenToFlowPosition(pointer)
        // Other cards came into view.
        held.targets = targetsIn(held.before.rects, held.ids, flow.getViewport(), camera.size())
        dragTo(node.id, { x: rect.x + to.x - from.x, y: rect.y + to.y - from.y })
      })
    },
    [pickUp, camera, dragTo],
  )

  /**
   * A press that moved a little is a click to the reader, but React Flow already took it for a drag and drops the click.
   * A press that stayed within 5 px opens the panel, as a click does (`onNodeClick`).
   */
  const openIfClicked = useCallback(
    (event: unknown) => {
      const e = event as MouseEvent
      if (playing.current || typeof e.clientX !== 'number') return
      if (Math.hypot(e.clientX - pressedAt.current.x, e.clientY - pressedAt.current.y) >= 5) return
      uiApi.openByItself()
    },
    [uiApi],
  )

  const onDragStop = useCallback(
    (event: unknown, node: { id: string }) => {
      const held = letGo()
      // After the card is let go, so the view moves a card that sits under the drawer only once nothing is held. A drag that
      // took the map along is no click, also where it ends at its press.
      if (!held?.pan?.moved()) openIfClicked(event)
      const current = viewRef.current
      // React Flow's own position has no snapping, so the drop is read from the map.
      const rect = current?.rects[node.id]
      const flow = flowRef.current
      if (!held || !current || !rect) return
      // Only the card in hand moves, to the nearest place where it covers nothing. It glides there from where it was let go.
      const at = landing(current, current.rects, [node.id], flow?.getViewport() ?? { x: 0, y: 0, zoom: 1 }, camera.size())[node.id] as Point
      dispatch({ type: 'cardsMoved', positions: { [node.id]: at } })
      if (at.x !== rect.x || at.y !== rect.y) showPushed([node.id])
      // The card is not held back while it moves. After the drop, a card that landed out of sight is brought back.
      const landed = { ...rect, ...at }
      const next = flow ? viewportShowing(flow.getViewport(), camera.size(), landed) : undefined
      if (next) camera.move(next, prefersStillness() ? 0 : DROP_PAN_MS, landed)
      // The map's pan limits follow the card once the view has committed, so the pan is asked once more then (`dropShown`).
      dropShown.current = { id: node.id, at }
    },
    [dispatch, letGo, showPushed, camera, openIfClicked],
  )

  // A card dropped out of sight is panned back. On a slow machine the glide starts before the pan limits of the map include
  // the card, and the limits pull the view back short of it, so once they include it, the card is brought into view again.
  useEffect(() => {
    const drop = dropShown.current
    const rect = drop ? shown?.rects[drop.id] : undefined
    const flow = flowRef.current
    if (!drop || !rect || !flow || rect.x !== drop.at.x || rect.y !== drop.at.y) return
    const all = limits.bounds
    if (rect.x < all.x || rect.y < all.y || rect.x + rect.width > all.x + all.width || rect.y + rect.height > all.y + all.height) return
    dropShown.current = undefined
    const next = viewportShowing(camera.heading() ?? flow.getViewport(), camera.size(), rect)
    if (next) camera.move(next, prefersStillness() ? 0 : DROP_PAN_MS, rect)
  }, [shown, limits, camera])

  /** The part in move mode, and how far the keys have taken it from where it was picked up. */
  const moving = useRef<{ id: string; dx: number; dy: number } | undefined>(undefined)
  /** What a screen reader hears about move mode. */
  const [said, setSaid] = useState('')
  const [moveOn, setMoveOn] = useState(false)

  /** Ends move mode. The part is dropped through the path of a pointer drop, or put back where it was. */
  const endMove = useCallback(
    (how: 'drop' | 'putBack') => {
      const mode = moving.current
      moving.current = undefined
      if (!mode) return
      if (how === 'drop' && (mode.dx !== 0 || mode.dy !== 0)) onDragStop({}, { id: mode.id })
      else {
        cancelHold()
        letGo()
      }
      setMoveOn(false)
      setSaid(how === 'drop' ? 'Dropped.' : 'Put back.')
    },
    [cancelHold, letGo, onDragStop],
  )

  /** Picks up the part in focus, or the selected one, for the keys. */
  const startMove = useCallback(() => {
    const current = viewRef.current
    if (!current || hold.current || playing.current || farRef.current) return
    const focused = document.activeElement?.closest<HTMLElement>('.react-flow__node-card')?.dataset.id
    const picked = store.getState().selection
    const id = focused ?? (picked?.type === 'component' ? picked.id : undefined)
    const name = id === undefined ? undefined : current.board.components.find((c) => c.id === id)?.label
    if (id === undefined || name === undefined || !current.rects[id]) return
    mapBox.current?.querySelector<HTMLElement>(`.react-flow__node-card[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
    pickUp([id], 'drag', undefined, () => endMove('putBack'))
    moving.current = { id, dx: 0, dy: 0 }
    setMoveOn(true)
    setSaid(`Moving ${name}. Arrow keys move it, Enter drops it, Escape puts it back.`)
  }, [pickUp, endMove, store])
  useLayoutEffect(() => {
    startMoveRef.current = startMove
  })

  // Keys for a part in move mode: the arrows, Enter and M. Escape puts it back, as for anything in hand (`takeInHand`).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const held = hold.current
      const mode = moving.current
      if (!held || !mode) return
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey
      const direction = plain ? DIRECTIONS[event.key] : undefined
      const drop = (plain && event.key === 'Enter') || matches('M', event)
      if (!direction && !drop) return
      event.stopPropagation()
      event.preventDefault()
      if (drop) {
        if (!event.repeat) endMove('drop')
      } else if (direction && !held.cancelled) {
        const by = (event.shiftKey ? 4 : 1) * LANE
        mode.dx += direction === 'left' ? -by : direction === 'right' ? by : 0
        mode.dy += direction === 'up' ? -by : direction === 'down' ? by : 0
        const home = held.before.rects[mode.id] as Rect
        const rect = { ...home, x: home.x + mode.dx, y: home.y + mode.dy }
        setView((v) => (v ? changed(v, mode.id, rect, { type: 'move' }) : v))
        // The view follows the part when it leaves the screen.
        const flow = flowRef.current
        const showing = flow ? viewportShowing(flow.getViewport(), camera.size(), rect) : undefined
        if (showing) camera.move(showing, 0, rect)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [endMove, camera])
  // Focus that leaves the part, or a walkthrough that starts, ends move mode as Escape does.
  useEffect(() => {
    if (step && moving.current) endMove('putBack')
  }, [step, endMove])

  // During a walkthrough a click on a part still opens it. Picking a part up does not.
  const onNodeClick = useCallback(
    (event: unknown, node: { id: string }) => {
      if (node.id.startsWith('group:')) {
        // A drag that pans the map across a box ends in a click too. Only a press that stayed put chooses; a key has no place.
        const e = event as MouseEvent
        if (e.detail > 0 && Math.hypot(e.clientX - pressedAt.current.x, e.clientY - pressedAt.current.y) >= 5) return
        const named = (e.target as Element).closest<HTMLElement>('[data-group-name]')?.dataset.groupName
        const under = mapBox.current ? groupAt(mapBox.current, e.clientX, e.clientY) : undefined
        chooseGroup(named ?? under ?? node.id.slice('group:'.length))
        return
      }
      // A click on a part opens the panel, including the one that is selected already, whose selection does not change.
      uiApi.openByItself()
      if (!playing.current) return
      pickedOnMap.current = node.id
      dispatch({ type: 'select', selection: { type: 'component', id: node.id } })
    },
    [chooseGroup, dispatch, uiApi],
  )

  /** A group is dragged by its name, or by its block in the far view. A drop makes one undo step, like a card's. */
  const groupMovable = activeTool === 'select' && !step
  useGroupDrag(mapBox, {
    enabled: groupMovable,
    far: () => farRef.current,
    toBoard: (at) => flowRef.current?.screenToFlowPosition(at) ?? at,
    begin: (group, press, at, follow) => {
      const current = viewRef.current
      if (!current || hold.current) return false
      const ids = current.board.components.filter((c) => c.group === group && current.rects[c.id]).map((c) => c.id)
      if (ids.length === 0) return false
      const held = pickUp(ids, 'drag', group)
      if (held) held.pan = camera.edgePan(press, at, follow)
      return true
    },
    live: () => hold.current?.group !== undefined && !hold.current.cancelled,
    move: (dx, dy) => {
      const held = hold.current
      if (held?.group !== undefined && !held.cancelled) setView((v) => (v ? carried(v, held, dx, dy) : v))
    },
    end: (dx, dy, dropped) => {
      if (!dropped) cancelHold()
      const held = letGo()
      const current = viewRef.current
      if (!held || !current) return
      // The group lands on whole lanes, so its area keeps off the lanes, then steps to a place where it covers nothing.
      const lanes = (d: number) => Math.round(d / LANE) * LANE
      const rects = { ...current.rects }
      for (const id of held.ids) {
        const home = held.before.rects[id] as Rect
        rects[id] = { ...home, x: home.x + lanes(dx), y: home.y + lanes(dy) }
      }
      const flow = flowRef.current
      const positions = landing(current, rects, held.ids, flow?.getViewport() ?? { x: 0, y: 0, zoom: 1 }, camera.size())
      const homeOf = (id: string) => held.before.rects[id] as Rect
      const stepOf = (id: string) => ({ x: (positions[id]?.x ?? 0) - homeOf(id).x, y: (positions[id]?.y ?? 0) - homeOf(id).y })
      const first = held.ids[0] as string
      if (held.ids.every((id) => stepOf(id).x === 0 && stepOf(id).y === 0)) {
        // Back where it started: the cards glide home and nothing is saved.
        const back = Object.fromEntries(held.ids.map((id) => [id, homeOf(id)]))
        setView((v) => (v ? settling(v, v.base, { ...v.rects, ...back }, held) : v))
      } else dispatch({ type: 'cardsMoved', positions })
      showPushed(held.ids)
      const was = held.before.geometry.groups.find((g) => g.id === held.group)
      if (!flow || !was) return
      const area = { ...was, x: was.x + stepOf(first).x, y: was.y + stepOf(first).y }
      const view = viewportShowing(flow.getViewport(), camera.size(), area)
      if (view) camera.move(view, prefersStillness() ? 0 : DROP_PAN_MS, area)
    },
  })

  /** Set as focus comes in, for the pan to a card that React Flow makes between the two halves of the event. */
  const afterFocus = useRef<() => void>(undefined)
  const pointerAt = useRef<Point>(undefined)
  // Only a pointer that moved: the browser also sends a move when the map slides under one that stands still. A finger points at nothing.
  const onPointerMove = useCallback(
    ({ clientX, clientY, buttons, pointerType, target }: ReactPointerEvent) => {
      const at = pointerAt.current
      if (pointerType === 'touch' || (at && at.x === clientX && at.y === clientY)) return
      pointerAt.current = { x: clientX, y: clientY }
      if (buttons !== 0 || hold.current || !(target instanceof Element)) return
      pointing.at(target, mapBox.current, farRef.current)
    },
    [pointing],
  )

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset) => {
      for (const change of changes) {
        if (change.type === 'select' && change.selected) {
          dispatch({ type: 'select', selection: { type: 'relationship', id: change.id } })
        }
      }
    },
    [dispatch],
  )

  // A click on a line that is chosen already changes nothing, and opens the panel all the same.
  const onEdgeClick = useCallback(() => uiApi.openByItself(), [uiApi])

  const nameOfMark = useCallback((mark: Mark) => (board ? spokenMark(mark, board) : ''), [board])
  const [tidied, setTidied] = useState<Tidied | undefined>(undefined)
  const boxesNow = useRef(boxes)
  useLayoutEffect(() => {
    boxesNow.current = boxes
  })
  /**
   * Something drawn is saved at once. A line of the pen that is clearly a shape is tidied after it, as a step of its own: the first
   * undo gives the drawn line back, and the next one takes it away.
   */
  const onDrawn = useCallback(
    (drawn: Drawn) => {
      const mark: Mark = { ...drawn, id: newId('mark'), createdAt: new Date().toISOString() }
      const zoom = flowRef.current?.getZoom() ?? 1
      const marks = store.getState().layer?.marks ?? []
      // A tap of the pen with no ink near it draws nothing.
      const inked = marks.map((m) => (m.kind === 'arrow' ? settled(m, boxesNow.current) : m))
      if (isLoneDot(mark, inked, CLICK_PX / zoom, DOT_NEAR / zoom)) return
      const before = marks.at(-1)
      dispatch({ type: 'markAdded', mark })
      const clean = mark.kind === 'stroke' ? cleanMark(mark, before, zoom, boxesNow.current) : undefined
      if (clean) dispatch({ type: 'markTidied', lines: clean.lines.map((l) => l.id), mark: clean.mark })
      const { id } = clean?.mark ?? mark
      const saved = store.getState().layer?.marks.find((m) => m.id === id)
      setTidied(clean && saved && !prefersStillness() ? { id, mark: saved, lines: clean.lines.map((l) => l.points) } : undefined)
      // A drawing is selected once it is drawn, so the sidebar offers its note at once. The pen and the arrow stay in hand.
      selectQuietly('mark', id)
      dispatch({ type: 'select', selection: { type: 'mark', id } })
      // The surface takes no focus, so it goes to the map, and the keys go on working.
      focusByHand(mapItself())
      uiApi.openByItself()
    },
    [dispatch, store, uiApi],
  )

  // A press chooses a drawing at once and opens nothing. Letting go of a click opens the panel (`onInkOpen`).
  const onInkSelect = useCallback(
    (id: string) => {
      const picked = store.getState().selection
      if (picked?.type === 'mark' && picked.id === id) return
      selectQuietly('mark', id)
      dispatch({ type: 'select', selection: { type: 'mark', id } })
    },
    [dispatch, store],
  )
  const onInkOpen = useCallback(
    (id: string) => {
      onInkSelect(id)
      uiApi.openByItself()
    },
    [onInkSelect, uiApi],
  )
  const onInkMoved = useCallback((id: string, mark: Mark) => dispatch({ type: 'markChanged', id, mark }), [dispatch])

  // A click beside a part does what Escape does to the selection and the panel.
  const onPaneClick = useCallback(() => {
    if (isThing(store.getState().selection)) clearSelection(dispatch, uiApi)
    else if (uiApi.store.getState().byItself) uiApi.closeByItself()
    // With nothing to clear, a click on the empty map puts the drawer away.
    else if (onMid()) uiApi.setSidebarOpen(false)
  }, [dispatch, store, uiApi])

  // Under the held Space alone, the cards stay focusable, so the focus stays on the one that has it.
  const props = mapProps(activeTool, step ? 'select' : chosenTool)
  // Under a tool that was chosen the cards take no focus, so the map takes it from the one that had it.
  useLayoutEffect(() => {
    if (!props.nodesFocusable && document.activeElement?.closest('.react-flow__node, .react-flow__edge, [data-group-name]')) focusByHand(mapItself())
  }, [props.nodesFocusable])

  if (!board || !graph) return null

  return (
    <div
      ref={mapBox}
      className={styles.canvas}
      onKeyDownCapture={(e) => {
        // Escape never selects, and Space pans. React Flow takes both as selection keys on a focused card or connection, so
        // they stop here. A button inside one keeps its Space.
        if (!(e.target instanceof Element)) return
        const card = e.target.closest('.react-flow__node, .react-flow__edge')
        if (card && (e.key === 'Escape' || (e.key === ' ' && card === e.target))) e.stopPropagation()
      }}
      onPointerMove={onPointerMove}
      onPointerLeave={() => pointing.at(undefined, mapBox.current, farRef.current)}
      data-labels={quiet || far ? 'quiet' : undefined}
      data-detail={detail}
      data-far={far || undefined}
      data-spot={spotlit || undefined}
      onFocus={() => afterFocus.current?.()}
      onFocusCapture={(e) => {
        afterFocus.current = camera.carry()
        focusInFar.current = e.target instanceof Element && e.target.closest('[data-unit], [data-far-label]') !== null
        litStore.point(focusedLines(e.target))
        if (lastInputWasKeyboard() && e.target instanceof Element && e.target.matches('[data-group-name]')) showName(e.target)
      }}
      onBlurCapture={(e) => {
        litStore.point(focusedLines(undefined))
        // Focus that leaves the part in move mode puts it back, as Escape does.
        if (moving.current && e.target instanceof Element && e.target.closest('.react-flow__node-card')?.getAttribute('data-id') === moving.current.id)
          endMove('putBack')
      }}
      onPointerDownCapture={(e) => {
        pressedAt.current = { x: e.clientX, y: e.clientY }
        pointing.press()
        // Nothing moves under a pointer that is down: a glide in flight stops where it is, for a press on the map itself. A
        // press on a control of the map lets it land, and a zoom button goes on from where it is going.
        const view = flowRef.current?.getViewport()
        const onMap = e.target instanceof Element && e.target.closest('.react-flow__renderer, [data-draw-surface]')
        if (view && onMap && e.button === 0 && camera.heading()) camera.move(view)
        // A click ends move mode as well.
        if (moving.current) endMove('putBack')
      }}
      data-tool={activeTool}
      // The tool that was chosen, while the hand under a held Space does not show yet.
      data-hand-waits={spaceHand === 'waits' && activeTool !== chosenTool ? chosenTool : undefined}
      data-group-drag={groupMovable || undefined}
      data-moving={moveOn || undefined}
      data-hover-scope=""
    >
      <style ref={pointing.sheet} />
      {bundleLift && <style>{bundleLift}</style>}
      <CameraContext.Provider value={camera}>
        <LitContext.Provider value={litStore}>
          <ReactFlow
            key={board.id}
            onMoveStart={onMoveStart}
            onMoveEnd={onMoveEnd}
            nodes={graph.nodes}
            edges={graph.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStart={onDragStart}
            onNodeDragStop={onDragStop}
            onNodeClick={onNodeClick}
            onEdgeClick={onEdgeClick}
            autoPanOnNodeDrag={false}
            panOnScroll={false}
            zoomOnScroll
            zoomOnPinch
            onPaneClick={onPaneClick}
            panOnDrag={props.panOnDrag}
            // With the Hand, a press that travels this far is still a click, and past it a drag pans, also one that starts on a
            // label, a drawing or a line. The map keeps still under what matches `.` and this name. Labels and drawings are
            // marked `nopan`, and the map gives every line the name itself, so with the Hand the name matches nothing.
            paneDragThreshold={activeTool === 'hand' ? HAND_SLOP : 0}
            noPanClassName={activeTool === 'hand' ? 'hand-pans-all:not(*)' : 'nopan'}
            nodesDraggable={props.nodesDraggable}
            elementsSelectable={props.elementsSelectable}
            minZoom={limits.minZoom}
            maxZoom={MAX_ZOOM}
            nodesConnectable={false}
            edgesFocusable={props.edgesFocusable && !far}
            nodesFocusable={props.nodesFocusable && !far}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            zoomOnDoubleClick={false}
            // A picked line stays in its place among the others. Version 13 lifts it over them unless told not to.
            elevateEdgesOnSelect={false}
            // The map has one dark look. Version 13 follows the system setting unless told which one.
            forceColorMode="dark"
            ariaLabelConfig={ARIA_LABELS}
            proOptions={{ hideAttribution: true }}
            aria-label="Map of the board"
            // Where focus rests after Escape clears the selection: the map itself, named for a screen reader.
            tabIndex={-1}
            data-map-focus=""
          >
            <FlowHandle onFlow={setFlow} />
            <MapKeys board={board} rects={placesNow} far={far} />
            <Background variant={BackgroundVariant.Dots} gap={24} size={1} />
            <KeepSelectionInView takePicked={takePicked} rectOf={rectOf} held={held !== undefined} />
            <StepFocus scenario={step?.scenario.id} index={step?.index} card={step?.focusParts[0]} />
            <Camera
              playing={step && playingNow}
              room={mapSize}
              step={step}
              dragging={held !== undefined}
              unsettled={interaction !== undefined && (interaction.held !== undefined || interaction.work.mode !== 'idle')}
              rectOf={rectOf}
            />
            <StepOffScreen parts={stepRects} room={mapSize} />
            <KeepInLimits limits={limits} opening={stillOpening} />
            <MapDrag parts={holding} />
            <LabelMode crowded={crowded} onChange={setQuiet} />
            <DetailMode onChange={setDetail} />
            {far && (
              <FarLayer
                groups={farGroups}
                bundles={bundles}
                tiles={farTiles}
                lit={farLit}
                selected={selection?.type === 'bundle' ? selection.id : undefined}
                selectedEnds={selectedEnds}
                words={describeBundle}
                onPick={chooseGroup}
                onOpen={openBundle}
              />
            )}
            <SnapGuides ref={guides} />
            <InkLayer
              nameOf={nameOfMark}
              marks={marks ?? NOTHING_DRAWN}
              boxes={boxes}
              tidied={tidied}
              selected={selection?.type === 'mark' ? selection.id : undefined}
              interactive={activeTool === 'select' || activeTool === 'hand'}
              movable={activeTool === 'select'}
              onSelect={onInkSelect}
              onOpen={onInkOpen}
              onMoved={onInkMoved}
              edgePan={camera.edgePan}
            />
            {isDrawing(activeTool) && <DrawSurface tool={activeTool} boxes={boxes} onDrawn={onDrawn} edgePan={camera.edgePan} />}
            {/* Tab goes from left to right: the zoom bar, then the tools. */}
            <ZoomBar />
            {!walkthrough && <Toolbar />}
            <SpaceHand />
            <HiddenDetail detail={detail} quiet={quiet} heldBack={heldBackLabels} noRoomAt={noRoomAt} />
            <WheelZoom parts={holding} />
            <LabelScale detail={detail} />
            {geometryNow && rectsNow && <LitPlacer store={litStore} edges={graph.edges} geometry={geometryNow} rects={rectsNow} far={far} />}
            <MapHint mapWidth={mapSize.width} onChange={measureMap} />
          </ReactFlow>
        </LitContext.Provider>
      </CameraContext.Provider>
      <div className={styles.live} role="status" aria-live="polite">
        {said}
      </div>
    </div>
  )
}

/**
 * Says what the view hides. The labels with no room depend on the label step, so this reads the zoom itself and renders
 * only when the step changes, never per frame of a glide.
 */
function HiddenDetail({ detail, quiet, heldBack, noRoomAt }: { detail: DetailLevel; quiet: boolean; heldBack: number; noRoomAt: ReadonlyMap<number, number> }) {
  const step = useViewportStore((s) => labelStep(s.transform[2]))
  const toasting = useToasting()
  const text = hiddenDetailText(detail, quiet, heldBack + (noRoomAt.get(step) ?? 0))
  if (!text) return null
  // What is hidden, then how to read it, which a narrow map leaves off.
  const end = text.indexOf('. ') + 1
  return (
    <div className={styles.hiddenDetail} data-testid="hidden-detail" data-yielding={toasting || undefined} role="status" aria-live="polite">
      {text.slice(0, end)} <span className={styles.how}>{text.slice(end + 1)}</span>
    </div>
  )
}

/** A press of Space that is let go within this time is a press. Any longer, it was the hand, which shows then. */
const SPACE_PRESS_MS = 250
/** A menu, a popover or a dialog over the page, which a press of Space must not act behind. */
const OPEN_LAYER = 'dialog[open], [role="dialog"], [role="menu"]'
/** A menu or a dialog, and the button of an open one, where Space always presses. */
const KEEPS_SPACE = 'dialog, [role="dialog"], [role="menu"], [role="listbox"], [aria-expanded="true"][aria-haspopup]'
/** What Space presses. It keeps the key only while its focus ring shows. */
const PRESSED_BY_SPACE = 'button, a, input, summary, [data-mark]'

/**
 * Holding Space pans the map from anywhere, whatever the tool, as in every drawing app. A short press does the main thing:
 * the main button of the walkthrough, or it puts everything away and shows the whole board.
 * Neither is so in a field, a menu or a dialog, or on a control with a focus ring, where Space types or presses.
 */
function SpaceHand() {
  const uiApi = useUiApi()
  const { context, press } = useCommands()
  useEffect(() => {
    /** When Space went down, until something else is pressed under it. */
    let since: number | undefined
    /** Space went down for the map, so its repeats and its release are the map's too, or a button would still press. */
    let taken = false
    let timer: number | undefined
    /** Where the pointer went down, to tell a drag. */
    let from = { x: 0, y: 0 }
    const take = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const show = () => {
      if (uiApi.store.getState().spaceHand) uiApi.setSpaceHand('shown')
    }
    const release = () => {
      since = undefined
      taken = false
      window.clearTimeout(timer)
      uiApi.setSpaceHand(false)
    }
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space') {
        since = undefined
        return
      }
      if (event.repeat) {
        if (taken) take(event)
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || uiApi.store.getState().view !== 'map') return
      const target = event.target
      if (editsText(target) || (target instanceof Element && (target.closest(KEEPS_SPACE) || (ringsShow() && target.closest(PRESSED_BY_SPACE))))) return
      take(event)
      taken = true
      // With a line or a part in hand, the hand would drop it.
      if (somethingInHand()) {
        since = undefined
        return
      }
      since = document.querySelector(OPEN_LAYER) ? undefined : event.timeStamp
      uiApi.setSpaceHand('waits')
      timer = window.setTimeout(show, SPACE_PRESS_MS)
    }
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !taken) return
      take(event)
      const short = since !== undefined && event.timeStamp - since < SPACE_PRESS_MS
      release()
      if (short) press(mainCommand(context().state))
    }
    const used = () => (since = undefined)
    const pointerDown = (event: PointerEvent) => {
      used()
      from = { x: event.clientX, y: event.clientY }
    }
    const pointerMove = (event: PointerEvent) => {
      if (event.buttons && Math.hypot(event.clientX - from.x, event.clientY - from.y) >= (event.pointerType === 'touch' ? 10 : 2)) show()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('pointerdown', pointerDown, true)
    window.addEventListener('pointermove', pointerMove, true)
    window.addEventListener('wheel', used, { capture: true, passive: true })
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('pointerdown', pointerDown, true)
      window.removeEventListener('pointermove', pointerMove, true)
      window.removeEventListener('wheel', used, { capture: true })
      window.removeEventListener('blur', release)
      release()
    }
  }, [uiApi, context, press])
  return null
}

/** Hands the map's instance to the canvas before any effect of the map runs, so the first camera move has it. */
function FlowHandle({ onFlow }: { onFlow: (flow: ReactFlowInstance) => void }) {
  const flow = useReactFlow()
  useLayoutEffect(() => onFlow(flow), [flow, onFlow])
  return null
}

/** The card or the connection that has focus, for the labels that light for it. */
function focusedLines(target: EventTarget | undefined): Pointed {
  const host = target instanceof Element ? target : undefined
  return {
    focusCard: host?.closest('.react-flow__node[data-id]')?.getAttribute('data-id') ?? undefined,
    focusLine: host?.closest('.react-flow__edge[data-id]')?.getAttribute('data-id') ?? undefined,
  }
}
