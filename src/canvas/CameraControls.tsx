import { useOnViewportChange, useOptionsStore, useReactFlow, useReactFlowStoreApi, useViewportStore, type Viewport } from '@xyflow/react'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { onSmall } from '../app/useMid'
import { hasRememberedView, writeHash } from '../app/view'
import type { Rect } from '../layout/geometry'
import { backInLimits, freeWidth, partsOffScreen, revealFrame, shiftBesideDrawer, stepFrame, viewportFor, zoomAround } from './camera'
import { GLIDE_MS, prefersStillness, useCamera } from './cameraContext'
import { lastInputWasKeyboard } from '../app/inputMode'
import { DUR } from '../app/motion'
import { blockRect } from './bundleFrame'
import { uncoveredArea, type Limits, type MapArea } from './framing'
import { detailFor, FAR_ENTER, labelScale, labelStep, nextDetail, type DetailLevel } from './far'

/** How long the camera glides to a walkthrough step. */
const STEP_MS = DUR.long
/** How long past its duration a step's glide may run before the map says it settled anyway: a backstop only. */
const BACKSTOP_MS = 250
/** How long the camera glides to uncover a part for the sidebar drawer: as long as the drawer takes to slide in. */
const DRAWER_MS = DUR.long
/** How long a change of the map's size waits before it keeps the middle of the view. */
const RESIZE_MS = 150

const sameSize = (a: { width: number; height: number } | undefined, b: { width: number; height: number }) =>
  a !== undefined && Math.round(a.width) === Math.round(b.width) && Math.round(a.height) === Math.round(b.height)

function box(rects: readonly Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined
  const minX = Math.min(...rects.map((r) => r.x))
  const minY = Math.min(...rects.map((r) => r.y))
  return { x: minX, y: minY, width: Math.max(...rects.map((r) => r.x + r.width)) - minX, height: Math.max(...rects.map((r) => r.y + r.height)) - minY }
}

/** Whether two viewports are the same view, under a pixel apart. */
const same = (a: Viewport, b: Viewport) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.zoom - b.zoom) <= 1e-3

/**
 * The viewport that pans a selected connection clear of the sidebar drawer, or undefined when its label (or its line, when
 * it has no label) is in the uncovered rectangle already. The two rects are read once, from the page.
 * A label held back for want of room (`data-hidden`, `data-no-room`) still has its place, and selection shows it there.
 */
function viewportBesideDrawer(view: Viewport, area: Parameters<typeof uncoveredArea>[0], id: string, ends?: Rect): Viewport | undefined {
  const map = document.querySelector('.react-flow')?.getBoundingClientRect()
  if (!map) return undefined
  const key = CSS.escape(id)
  const drawn = (el: Element | null) => {
    const r = el?.getBoundingClientRect()
    return r && (r.width > 0 || r.height > 0) ? r : undefined
  }
  // A connection with no label, or none laid out, is found by its line.
  const target =
    drawn(document.querySelector(`[data-label][data-edge="${key}"]`)) ?? drawn(document.querySelector(`g[data-edge="${key}"] .react-flow__edge-path`))
  if (!target) return undefined
  // The cards at both ends, where they are on screen now. They clear the drawer with the label when the zoom leaves room for all three.
  const whole = ends && { left: ends.x * view.zoom + view.x, right: (ends.x + ends.width) * view.zoom + view.x }
  const dx = shiftBesideDrawer({ left: target.left - map.left, right: target.right - map.left }, uncoveredArea(area), whole)
  return dx === 0 ? undefined : { ...view, x: view.x + dx }
}

/**
 * Keeps the selected part in view. On a narrow map every card is tiny, so it zooms in on the part.
 * A part picked on the map itself (a click, or the start of a drag) is under the pointer already, so the view stays put.
 */
export function KeepSelectionInView({
  takePicked,
  rectOf,
  held,
}: {
  takePicked: () => string | undefined
  rectOf: (id: string) => Rect | undefined
  held: boolean
}) {
  const { selection, board } = useAppStore(useShallow((s) => ({ selection: s.selection, board: s.board })))
  const flow = useReactFlow()
  const camera = useCamera()
  const width = useViewportStore((s) => s.width)
  const drawer = useUi((u) => u.drawer)
  const previous = useRef<string | undefined>(undefined)
  // Moving the view under a card in hand would move it away from the pointer.
  const holding = useRef(held)
  useLayoutEffect(() => {
    holding.current = held
  }, [held])
  /** The selection that was picked on the map, which the drawer opening does not move the view for. */
  const pickedKey = useRef<string | undefined>(undefined)
  const key = selection && selection.type !== 'board' ? `${selection.type}:${selection.id}` : undefined

  /** Moves the camera so the selection shows in the part of the map that is not under the drawer. */
  const reveal = useCallback(
    (picked: boolean) => {
      if (!selection || selection.type === 'board' || !board || holding.current) return
      const area = camera.size()
      const narrow = width > 0 && width < 600
      if (selection.type === 'relationship') {
        const r = board.relationships.find((x) => x.id === selection.id)
        const ends = r ? box([rectOf(r.from), rectOf(r.to)].filter((x): x is Rect => x !== undefined)) : undefined
        if (!ends) return
        if (!narrow) {
          // At mid width the open drawer may lie over the line or its label: pan, never zoom, just clear of it.
          const next = area.right ? viewportBesideDrawer(flow.getViewport(), area, selection.id, camera.boxOf(selection) ?? ends) : undefined
          if (next) camera.move(next, prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
          return
        }
        camera.frame({ box: ends, padding: 0.25, maxZoom: 0.9 })
        return
      }
      if (selection.type === 'bundle') {
        const ends = box([blockRect(board, rectOf, selection.a), blockRect(board, rectOf, selection.b)].filter((x): x is Rect => x !== undefined))
        if (!ends || !narrow) return
        camera.frame({ box: ends, padding: 0.12, maxZoom: 1 })
        return
      }
      const node = rectOf(selection.id)
      if (!node) return
      const { x, zoom } = flow.getViewport()
      // A card picked on the map is under the pointer already, so the view stays put.
      // Only a card under the sidebar drawer moves.
      if (selection.type === 'component' && picked && (node.x + node.width) * zoom + x <= freeWidth(area)) return
      const next = viewportFor(flow.getViewport(), area, node, narrow)
      // The card glides left as the drawer slides in, one motion for the two.
      if (next) camera.move(next, !area.right || prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
    },
    [selection, board, camera, flow, width, rectOf],
  )

  useEffect(() => {
    if (previous.current === key) return
    previous.current = key
    const here = takePicked()
    const picked = selection?.type === 'component' && here === selection.id
    pickedKey.current = picked ? key : undefined
    reveal(picked)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reveal` follows the size of the map, which does not start a reveal of its own
  }, [key, selection, takePicked])

  // The sidebar drawer opening over a part that is already selected.
  useEffect(() => {
    if (drawer) reveal(pickedKey.current === key)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new reveal starts only when the drawer opens or closes
  }, [drawer])

  return null
}

/**
 * Frames the map in the room that notices and the controls at the bottom leave free. The first frame shows the whole
 * board. Every start and every step of a walkthrough glides to the middle of that room with the step's parts, from the
 * parts and the room alone, so a restart shows the same view; a step that names no parts is the whole board. A step's
 * view follows the room while the reader leaves it alone. A resize of the map fits a view the reader has not moved
 * again, and otherwise keeps the middle of the view, once nothing is held.
 * Once the first frame is placed, the map carries `data-opened="map"` or `data-opened="overview"`, the view the board opened on, and it keeps that
 * for good. A board opened on a view the reader chose before has it as soon as the map exists, since its first frame
 * waits for a map that is in front.
 * While the camera glides, the map carries `data-camera="gliding"`, and `data-camera="settled"` once it rests, so a
 * test waits on that state and never on a clock.
 */
export function Camera({
  playing,
  room,
  focus,
  dragging,
  rectOf,
}: {
  /** The walkthrough that shows a step: a new object at every start and step. */
  playing: object | undefined
  /** The room the overlays take at each side of the map. */
  room: { top?: number; bottom?: number; right?: number }
  focus: readonly string[]
  dragging: boolean
  rectOf: (id: string) => Rect | undefined
}) {
  const camera = useCamera()
  const flow = useReactFlow()
  const ui = useUiApi()
  const boardId = useAppStore((s) => s.board?.id)
  const map = useOptionsStore((s) => s.domNode)
  const width = useViewportStore((s) => s.width)
  const height = useViewportStore((s) => s.height)
  const drawer = useUi((u) => u.drawer)
  const goal = useUi((u) => u.view === 'overview' && u.overviewView === 'goal')
  const latest = useRef({ playing, focus })
  const shown = useRef<object | undefined>(undefined)
  /** Where the step that shows was framed. A view still there is the step's to move again, any other is the reader's. */
  const stepView = useRef<Viewport | undefined>(undefined)
  const framed = useRef<{ width: number; height: number } | undefined>(undefined)
  const started = useRef(false)
  const busy = useRef(dragging)
  const waiting = useRef(false)
  // Whether a step's glide is in flight. Where it is going is the camera's heading, which a step that lands mid-glide is
  // compared with, so a second glide replaces the first instead of queueing behind it.
  const gliding = useRef(false)
  const settleTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    latest.current = { playing, focus }
  })

  // A board with a view on record opens on it and nothing can change that, but a map behind the Overview is never given a
  // size, so its first frame waits for the reader to come to it. The opening is decided now.
  useEffect(() => {
    if (map && boardId !== undefined && hasRememberedView(boardId) && !map.hasAttribute('data-opened'))
      map.setAttribute('data-opened', ui.store.getState().view)
  }, [map, boardId, ui])

  // The map says when its camera is at rest. A glide's backstop timer never outlives the map.
  useEffect(() => {
    if (map) map.setAttribute('data-camera', 'settled')
    return () => window.clearTimeout(settleTimer.current)
  }, [map])

  /**
   * Marks the map's camera state. A glide ends when the camera lands where it was going, or when the reader or another
   * move takes the camera over; the timer only backs that up, should neither ever be reported.
   */
  const settle = useCallback(
    function settle(glide: boolean, duration = 0) {
      if (!map) return
      window.clearTimeout(settleTimer.current)
      gliding.current = glide
      map.setAttribute('data-camera', glide ? 'gliding' : 'settled')
      if (glide) settleTimer.current = window.setTimeout(() => settle(false), duration + BACKSTOP_MS)
    },
    [map],
  )

  // The map moves between the Map and the Goal view of the Overview with a view of its own for each, so the change of its size
  // is no reason to keep the middle of a view (`Canvas` puts each view in its place).
  useEffect(() => {
    framed.current = undefined
  }, [goal])

  // The camera's heading goes when its glide lands or is taken over, and the step's glide is over with it.
  const ended = useCallback(() => {
    if (gliding.current && camera.heading() === undefined) settle(false)
  }, [camera, settle])
  useOnViewportChange({ onStart: ended, onEnd: ended })
  // Version 13 reports no start for a move the camera makes itself, so a move that takes the camera over is seen in the view.
  const { viewportStore } = useReactFlowStoreApi()
  useEffect(() => viewportStore.subscribe((state, prev) => state.transform !== prev.transform && ended()), [viewportStore, ended])

  const fit = useCallback(
    (animate: boolean, step: boolean) => {
      const { playing: walking, focus: parts } = latest.current
      const duration = animate && !prefersStillness() ? STEP_MS : 0
      // Only a step frames its parts. The first frame fits the whole board, even when a walkthrough already plays.
      const rects = step && walking ? parts.map(rectOf).filter((r): r is Rect => r !== undefined) : []
      // A step that names no parts is the whole board: the overview, in the far view if need be.
      const framing = stepFrame(rects, camera.size()) ?? { readable: true, fromNear: step }
      // A frame the camera is at already, or already heading for, is no move at all.
      const going = camera.heading()
      const next = camera.preview(framing)
      if (step && same(going ?? flow.getViewport(), next)) {
        stepView.current = next
        // The glide in flight ends when it lands. Without one, the camera is at rest already.
        if (!going) settle(false)
        return
      }
      stepView.current = camera.frame(framing, duration)
      settle(duration > 0, duration)
      framed.current = map ? map.getBoundingClientRect() : undefined
    },
    [camera, map, rectOf, flow, settle],
  )

  /** Frames the step again in the room as it is now, unless the reader has moved the view. Returns whether it did. */
  const reframe = useCallback(() => {
    const view = stepView.current
    if (!latest.current.playing || !view || !same(camera.heading() ?? flow.getViewport(), view)) return false
    fit(true, true)
    return true
  }, [fit, camera, flow])

  // The first frame waits for the map to have a size.
  useEffect(() => {
    if (started.current || !map || width === 0 || height === 0) return
    started.current = true
    fit(false, false)
    // A walkthrough that started with the board, before the map had a size, is framed now, at once: the opening has no glide.
    shown.current = latest.current.playing
    if (shown.current) fit(false, true)
    // In a very small window, a board opened for the first time whose whole is in the far view opens on the Overview, which
    // lists everything grouped. A view the reader has chosen before wins, and the Map tab still shows the far view.
    const overview = onSmall() && boardId !== undefined && !shown.current && !hasRememberedView(boardId) && flow.getViewport().zoom < FAR_ENTER
    if (overview) {
      ui.setViewState('overview')
      writeHash('overview', false, boardId)
    }
    // Says which view the first frame chose, so a test waits on that and never on a clock.
    if (!map.hasAttribute('data-opened')) map.setAttribute('data-opened', overview ? 'overview' : ui.store.getState().view)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the first frame decides
  }, [map, width, height, fit])

  useEffect(() => {
    // Until the first frame, a step waits for it: the first frame frames the step that plays then.
    if (!started.current || shown.current === playing) return
    shown.current = playing
    // A walkthrough that ends frames the whole board.
    fit(true, true)
  }, [playing, fit])

  // A notice that comes or goes, a drawer, or a bar that changes height moves the middle of the free room.
  useEffect(() => {
    if (!busy.current) reframe()
    else waiting.current = true
  }, [room.top, room.bottom, room.right, drawer, reframe])

  // A new size of the map, such as the sidebar opening, closing, or changing width, keeps what is in the middle of the
  // view where it was. The zoom stays unless the new limits ask for another one. A view still fitted is fitted again.
  const keepMiddle = useCallback(() => {
    if (!map) return
    const now = map.getBoundingClientRect()
    const before = framed.current
    framed.current = now
    if (reframe() || !before || sameSize(before, now)) return
    // A view the reader has not moved since it was fitted is fitted again, or already was.
    if (camera.refit()) return
    const view = flow.getViewport()
    camera.move({ x: view.x + (now.width - before.width) / 2, y: view.y + (now.height - before.height) / 2, zoom: view.zoom })
  }, [camera, flow, map, reframe])

  useEffect(() => {
    if (!started.current) return
    const timer = window.setTimeout(() => {
      // Moving the view under a held card would move it away from the pointer. It waits for the drop.
      if (busy.current) waiting.current = true
      else keepMiddle()
    }, RESIZE_MS)
    return () => window.clearTimeout(timer)
  }, [width, height, keepMiddle])

  useEffect(() => {
    busy.current = dragging
    if (dragging || !waiting.current) return
    waiting.current = false
    keepMiddle()
  }, [dragging, keepMiddle])

  return null
}

/**
 * A step taken with focus on the map or on nothing moves focus to the card it is about. Anything else, the walkthrough
 * bar's buttons included, keeps its focus. The map does not pan to that card: the camera is taking the view there, and a
 * pan would cut its glide short.
 */
export function StepFocus({ scenario, index, card }: { scenario: string | undefined; index: number | undefined; card: string | undefined }) {
  const { optionsStore } = useReactFlowStoreApi()
  const stepped = useRef<{ scenario: string; index: number }>(undefined)
  useEffect(() => {
    const was = stepped.current
    stepped.current = scenario === undefined || index === undefined ? undefined : { scenario, index }
    if (!card || !was || was.scenario !== scenario || was.index === index) return
    const at = document.activeElement
    if (at && at !== document.body && !at.closest('.react-flow')) return
    optionsStore.setState({ autoPanOnNodeFocus: false })
    optionsStore
      .getState()
      .domNode?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(card)}"]`)
      ?.focus({ preventScroll: true })
    optionsStore.setState({ autoPanOnNodeFocus: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the step is the only trigger
  }, [scenario, index])
  return null
}

/**
 * When the limits change, after a drop or when the map changes size, a view that is now out of bounds glides back in.
 * React Flow keeps the user's own panning inside the limits, but it does not move a view that the limits moved past.
 */
export function KeepInLimits({ limits, opening }: { limits: Limits; opening: () => boolean }) {
  const flow = useReactFlow()
  const camera = useCamera()
  // Behind the Overview the map takes the whole width, but nobody sees it: the view waits there, as the reader left it.
  const hidden = useUi((u) => u.view === 'overview' && u.overviewView !== 'goal')
  const judged = useRef<{ width: number; height: number }>(undefined)
  useEffect(() => {
    if (hidden) return
    // A fitted view in a new room, or while the board is still opening, is fitted again. A view fitted before a card
    // moved is not: it is pulled back inside the limits like any other.
    if (camera.refit(opening()) === 'framed') return
    // A glide in flight is judged where it is going, so new limits in the same commit, such as the walkthrough bar
    // coming or going, never cut short a glide that lands inside them.
    const now = camera.heading() ?? flow.getViewport()
    const size = camera.size()
    if (size.width === 0 || size.height === 0) return
    // A new size of the map keeps the middle of the view where it was (`keepMiddle`), and that move lands inside the limits.
    // Pulling the old view in first would make it start from the wrong place. A later change of the limits is judged.
    const resized = judged.current !== undefined && (judged.current.width !== size.width || judged.current.height !== size.height)
    judged.current = { width: size.width, height: size.height }
    if (resized) return
    const next = backInLimits(now, limits, size)
    if (next) camera.pull(next, prefersStillness() ? 0 : GLIDE_MS)
  }, [limits, flow, camera, opening, hidden])
  return null
}

/** The most one wheel event may change the zoom: a share of 20 per cent either way. */
const WHEEL_STEP = 1.2

/** A mouse wheel notch is a delta of this many units, or a multiple of it. */
const NOTCH = 120
/** How long after a swipe the next wheel events are still part of it, even when one looks like a notch. */
const SWIPE_MS = 200

/**
 * Whether a wheel event is a two-finger swipe on a trackpad and not a mouse wheel notch. Most browsers send
 * `wheelDeltaY`, a multiple of 120 for a notch at any page zoom, so a vertical event with one is a notch. Otherwise a
 * swipe has a fractional delta or one under 60 pixels. A sideways part always makes a swipe. Lines and pages
 * (`deltaMode` other than 0) come from a mouse. Ctrl or Cmd with the wheel is a zoom, never a swipe.
 */
function swipes(event: WheelEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.deltaMode !== 0) return false
  if (event.deltaX !== 0) return true
  const { wheelDeltaY } = event as WheelEvent & { wheelDeltaY?: number }
  if (wheelDeltaY) return wheelDeltaY % NOTCH !== 0
  return !Number.isInteger(event.deltaY) || Math.abs(event.deltaY) < NOTCH / 2
}

/**
 * A swipe pans the map. A pinch on a trackpad (which arrives as Ctrl and wheel), Cmd and wheel, and a mouse wheel notch zoom around the
 * pointer. A notch sends a large delta, and React Flow turns the largest ones into a jump of several times the size.
 * This takes those events first and keeps each one to a step of about 20 per cent, inside the zoom limits. Panning is
 * also by dragging the empty map, with Space held, or with the Hand tool.
 */
export function WheelZoom() {
  const flow = useReactFlow()
  const camera = useCamera()
  const ui = useUiApi()
  const map = useOptionsStore((s) => s.domNode)
  useEffect(() => {
    if (!map) return
    const mac = /Mac/i.test(navigator.platform)
    // When the last swipe event came. A fast flick sends large whole deltas, which must not turn into a zoom half way.
    let swiped = Number.NEGATIVE_INFINITY
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element | null)?.closest('.nowheel')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      // On the Overview, a page that scrolls keeps the wheel until the map is clicked or has the focus. A pinch still zooms.
      const page = ui.store.getState().view === 'overview' ? map.closest('main')?.querySelector<HTMLElement>('[data-overview-page]') : null
      if (page && !event.ctrlKey && !event.metaKey && page.scrollHeight > page.clientHeight + 1 && !map.contains(document.activeElement)) {
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.clientHeight : 1
        page.scrollBy(event.deltaX * unit, event.deltaY * unit)
        return
      }
      // The view does not move under a group in hand.
      if (map.closest('[data-carrying]')) return
      if (swipes(event) || (!event.ctrlKey && event.deltaMode === 0 && event.timeStamp - swiped < SWIPE_MS)) {
        swiped = event.timeStamp
        const at: Viewport = flow.getViewport()
        camera.move({ ...at, x: at.x - event.deltaX, y: at.y - event.deltaY })
        return
      }
      const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002
      // A pinch on a Mac, or Cmd and a swipe, sends small deltas, so it is amplified. A wheel notch is not.
      const octaves = -event.deltaY * unit * ((mac && event.ctrlKey) || event.metaKey ? 10 : 1)
      const limit = Math.log2(WHEEL_STEP)
      const limits = camera.limits()
      const view: Viewport = flow.getViewport()
      // At or under the lowest zoom, as when the hint has gone from under a fitted view, there is nothing further out.
      if (octaves < 0 && view.zoom <= limits.minZoom + 1e-6) return
      const next = Math.min(limits.maxZoom, Math.max(limits.minZoom, view.zoom * 2 ** Math.max(-limit, Math.min(limit, octaves))))
      if (next === view.zoom) return
      // Zoomed all the way out, the whole board is in view.
      if (next <= limits.minZoom + 1e-6) {
        camera.frame()
        return
      }
      // The point under the pointer stays where it is.
      const rect = map.getBoundingClientRect()
      camera.move(zoomAround(view, next, { x: event.clientX - rect.left, y: event.clientY - rect.top }))
    }
    map.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => map.removeEventListener('wheel', onWheel, { capture: true })
  }, [map, flow, camera, ui])
  return null
}

/** Zoom at and above which every connection label shows on a crowded map. */
export const LABELS_ZOOM = 0.9

/**
 * Sets `--label-scale` on the map so line labels never draw under 12 px on screen at any detail level, and `data-label-step`
 * to the label scale in tenths. Writes only when the quantized step changes, so zooming never triggers redundant style recalculations.
 */
export function LabelScale({ detail }: { detail: DetailLevel }) {
  const map = useOptionsStore((s) => s.domNode)
  const { viewportStore } = useReactFlowStoreApi()
  useLayoutEffect(() => {
    if (!map) return
    let lastLabel = ''
    const far = detail === 'far'
    const apply = (zoom: number) => {
      const scale = labelScale(zoom, far)
      const nextLabel = scale.toFixed(far ? 2 : 1)
      if (nextLabel !== lastLabel) {
        lastLabel = nextLabel
        map.style.setProperty('--label-scale', nextLabel)
        // The scale in tenths, which says which labels have no room (see `stepsWithoutRoom`). The far view draws no labels.
        if (far) map.removeAttribute('data-label-step')
        else map.setAttribute('data-label-step', String(labelStep(zoom)))
      }
    }
    apply(viewportStore.getState().transform[2])
    return viewportStore.subscribe((state, prev) => {
      if (state.transform[2] !== prev.transform[2]) apply(state.transform[2])
    })
  }, [map, viewportStore, detail])
  return null
}

/**
 * Reports the map's detail level (`full`, `title`, or `far`). Opening a board picks the level from its fit zoom alone
 * (never from an earlier board's state); later zoom changes apply hysteresis at both boundaries so a small resize does
 * not flip the level back and forth. Only a crossing renders.
 */
export function DetailMode({ onChange }: { onChange: (detail: DetailLevel) => void }) {
  const { viewportStore } = useReactFlowStoreApi()
  const camera = useCamera()
  useLayoutEffect(() => {
    let detail: DetailLevel = detailFor(viewportStore.getState().transform[2])
    onChange(detail)
    return viewportStore.subscribe((state, prev) => {
      if (state.transform === prev.transform) return
      const next = nextDetail(detail, state.transform[2])
      const going = camera.heading()
      // A glide can dip into another level on its way. The map takes only a level that still holds where the camera is going.
      if (next === detail || (going && nextDetail(next, going.zoom) !== next)) return
      detail = next
      onChange(detail)
    })
  }, [viewportStore, camera, onChange])
  return null
}

/**
 * Reports whether connection labels step back on a crowded map below `LABELS_ZOOM`.
 * Uncrowded boards keep every line label shown across both `full` and `title` levels.
 */
export function LabelMode({ crowded, onChange }: { crowded: boolean; onChange: (quiet: boolean) => void }) {
  const near = useViewportStore((s) => s.transform[2] >= LABELS_ZOOM)
  const quiet = !near && crowded
  useLayoutEffect(() => onChange(quiet), [quiet, onChange])
  return null
}

/**
 * Counts the parts of a walkthrough step that are off the screen, for the hint in the walkthrough bar, and says how to
 * bring them into view. It writes to the screen state only when the count changes, so a pan or a zoom draws nothing.
 * A glide counts from where it is going.
 */
export function StepOffScreen({ parts, room }: { parts: readonly Rect[]; room: MapArea }) {
  const camera = useCamera()
  const ui = useUiApi()
  const { optionsStore, viewportStore } = useReactFlowStoreApi()
  const drawer = useUi((u) => u.drawer)

  useEffect(() => {
    const map = optionsStore.getState().domNode
    if (!map || parts.length === 0 || room.width === 0) return
    // What covers the map now. `room` keeps the room of a closed drawer for the zoom limits, so it only says when to look again.
    const area = camera.size()
    const origin = map.getBoundingClientRect()
    const overlays = [...document.querySelectorAll('[data-covers-map]')].map((el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top }
    })
    const off = () => {
      const [x, y, zoom] = viewportStore.getState().transform
      return partsOffScreen(parts, camera.heading() ?? { x, y, zoom }, area, overlays)
    }
    const show = () => {
      const framing = revealFrame(parts, off(), camera.size())
      if (framing) camera.frame(framing, prefersStillness() ? 0 : STEP_MS)
    }
    let said: number | undefined
    const say = () => {
      const count = off().length
      if (count === said) return
      said = count
      ui.setOffScreen(count ? { count, show } : undefined)
    }
    say()
    const stop = viewportStore.subscribe(say)
    return () => {
      stop()
      ui.setOffScreen(undefined)
    }
  }, [parts, room, drawer, camera, ui, optionsStore, viewportStore])

  return null
}
