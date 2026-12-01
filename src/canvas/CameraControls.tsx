import { useOnViewportChange, useReactFlow, useStore, useStoreApi, type Viewport } from '@xyflow/react'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { hasRememberedView, writeHash } from '../app/view'
import { usePhone } from '../app/usePhone'
import type { Rect } from '../layout/geometry'
import { clampViewport, boxInView, frameViewport, freeWidth, shiftBesideDrawer, uncoveredArea, viewportFor, zoomAround, type Limits } from './camera'
import { GLIDE_MS, prefersStillness, useCamera } from './cameraContext'
import { lastInputWasKeyboard } from '../app/inputMode'
import { blockRect } from './bundleFrame'
import { detailFor, FAR_ENTER, FAR_EXIT, labelScale, labelStep, nameLines, nextDetail, TITLE_LEVEL_PX, titleScale, type DetailLevel } from './far'

/** How long the camera glides to a walkthrough step whose targets are out of view. */
const STEP_MS = 300
/** How long past its duration a step's glide may run before the map says it settled anyway: a backstop only. */
const BACKSTOP_MS = 250
/** How long the camera glides to uncover a part for the sidebar drawer: as long as the drawer takes to slide in. */
const DRAWER_MS = 200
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

/** Whether, at this viewport, some of these parts are tiles in the far view too small to carry their own names. */
const specks = (view: Viewport, rects: readonly Rect[]) => view.zoom < FAR_EXIT && rects.some((r) => nameLines(view.zoom, r.width, r.height) === 0)

/** Whether every one of these parts reads at this viewport: out of the far view, or a tile that carries its own name. */
const legible = (view: Viewport, rects: readonly Rect[]) => view.zoom >= FAR_EXIT || rects.every((r) => nameLines(view.zoom, r.width, r.height) > 0)

/** How much closer a frame must bring parts too small to read before a step moves for them: a quarter, so the move shows. */
const CLOSER = 1.25

/** Whether framing these parts helps a reader who cannot read them now: it makes them legible, or brings them much closer. */
const helps = (now: Viewport, framed: Viewport, rects: readonly Rect[]) => legible(framed, rects) || framed.zoom >= now.zoom * CLOSER

/**
 * The viewport that pans a selected connection clear of the sidebar drawer, or undefined when its label (or its line, when
 * it has no label) is in the uncovered rectangle already. The two rects are read once, from the page.
 * A label held back for want of room (`data-hidden`, `data-no-room`) still has its place, and selection shows it there.
 */
function viewportBesideDrawer(view: Viewport, area: Parameters<typeof uncoveredArea>[0], id: string): Viewport | undefined {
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
  const dx = shiftBesideDrawer({ left: target.left - map.left, right: target.right - map.left }, uncoveredArea(area))
  return dx === 0 ? undefined : { ...view, x: view.x + dx }
}

/**
 * Keeps the selected part in view. On a narrow screen the whole map is tiny, so it zooms in on the part.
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
  const { selection, board, playing } = useAppStore(useShallow((s) => ({ selection: s.selection, board: s.board, playing: s.walkthrough !== undefined })))
  const flow = useReactFlow()
  const camera = useCamera()
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const phone = usePhone()
  const stop = useUi((u) => u.sheet)
  const drawer = useUi((u) => u.drawer)
  const previous = useRef<string | undefined>(undefined)
  // Moving the view under a card in hand would move it away from the pointer.
  const holding = useRef(held)
  useLayoutEffect(() => {
    holding.current = held
  }, [held])
  /** The selection that was picked on the map, which the sheet coming up does not move the view for. */
  const pickedKey = useRef<string | undefined>(undefined)
  const key = selection && selection.type !== 'board' ? `${selection.type}:${selection.id}` : undefined
  // On a phone the sheet covers the lower half of the map once a selection raises it, so the part has to sit in the upper half.
  const covered = phone && !playing && stop !== 2

  /** Moves the camera so the selection shows in the part of the map that is not under the sheet. */
  const reveal = useCallback(
    (picked: boolean) => {
      if (!selection || selection.type === 'board' || !board || holding.current) return
      const size = camera.size()
      // The controls at the bottom of the map sit under the sheet, so the half above it has none.
      const area = covered ? { ...size, height: size.height / 2, bottom: 0 } : size
      const narrow = width > 0 && width < 600
      if (selection.type === 'relationship') {
        const r = board.relationships.find((x) => x.id === selection.id)
        const ends = r ? box([rectOf(r.from), rectOf(r.to)].filter((x): x is Rect => x !== undefined)) : undefined
        if (!ends) return
        if (!narrow) {
          // At mid width the open drawer may lie over the line or its label: pan, never zoom, just clear of it.
          const next = area.right ? viewportBesideDrawer(flow.getViewport(), area, selection.id) : undefined
          if (next) camera.move(next, prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
          return
        }
        if (!covered) {
          camera.frame({ box: ends, padding: 0.25, maxZoom: 0.9 })
          return
        }
        // Both ends fit in the part of the map above the sheet, at any zoom the limits allow.
        // Set directly: `move` would center a board that fits in the map on the whole map, under the sheet.
        void flow.setViewport(frameViewport(camera.limits(), area, { box: ends, padding: 0.25, maxZoom: 0.9 }), { duration: 0 })
        return
      }
      if (selection.type === 'bundle') {
        const ends = box([blockRect(board, rectOf, selection.a), blockRect(board, rectOf, selection.b)].filter((x): x is Rect => x !== undefined))
        if (!ends || !narrow) return
        // Both ends in the part of the map above the sheet, as for a connection.
        if (!covered) camera.frame({ box: ends, padding: 0.12, maxZoom: 1 })
        else void flow.setViewport(frameViewport(camera.limits(), area, { box: ends, padding: 0.12, maxZoom: 1 }), { duration: 0 })
        return
      }
      const node = rectOf(selection.id)
      if (!node) return
      const { x, zoom } = flow.getViewport()
      // A card picked on the map is under the pointer already, so the view stays put, even where the sheet covers it.
      // Only a card under the sidebar drawer moves.
      if (selection.type === 'component' && picked && (node.x + node.width) * zoom + x <= freeWidth(area)) return
      const next = viewportFor(flow.getViewport(), area, node, narrow)
      // The card glides left as the drawer slides in, one motion for the two.
      if (next) camera.move(next, !area.right || prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
    },
    [selection, board, camera, flow, width, covered, rectOf],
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

  // The sheet coming up to half over a part that is already selected.
  useEffect(() => {
    if (phone && stop === 1 && pickedKey.current !== key) reveal(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new reveal starts only when the sheet stop or its height changes
  }, [phone, stop, height])

  // The sidebar drawer opening over a part that is already selected.
  useEffect(() => {
    if (drawer) reveal(pickedKey.current === key)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new reveal starts only when the drawer opens or closes
  }, [drawer])

  return null
}

/**
 * Frames the map in the room that notices and the controls at the bottom leave free. The first frame shows the whole
 * board. A walkthrough step glides to the parts it is about only when they lie outside the view, and leaves the
 * camera where it is when they are on screen already; a step that names no parts is the whole board. A resize of
 * the map fits a view the reader has not moved again, and otherwise keeps the middle of the view, once nothing is held.
 * Once the first frame is placed, the map carries `data-opened="map"` or `data-opened="overview"`, the view the board opened on, and it keeps that
 * for good. A board opened on a view the reader chose before has it as soon as the map exists, since its first frame
 * waits for a map that is in front.
 * While the camera glides, the map carries `data-camera="gliding"`, and `data-camera="settled"` once it rests, so a
 * test waits on that state and never on a clock.
 */
export function Camera({
  stepKey,
  top,
  focus,
  dragging,
  rectOf,
}: {
  stepKey: string | undefined
  top: number
  focus: readonly string[]
  dragging: boolean
  rectOf: (id: string) => Rect | undefined
}) {
  const camera = useCamera()
  const flow = useReactFlow()
  const ui = useUiApi()
  const phone = usePhone()
  const boardId = useAppStore((s) => s.board?.id)
  const map = useStore((s) => s.domNode)
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const latest = useRef({ stepKey, focus })
  const shown = useRef<string | undefined>(undefined)
  const framed = useRef<{ width: number; height: number } | undefined>(undefined)
  const started = useRef(false)
  const busy = useRef(dragging)
  const waiting = useRef(false)
  // Whether a step's glide is in flight. Where it is going is the camera's heading, which a step that lands mid-glide is
  // judged against, so a second glide replaces the first instead of queueing behind it.
  const gliding = useRef(false)
  const settleTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    latest.current = { stepKey, focus }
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

  // The camera's heading goes when its glide lands or is taken over, and the step's glide is over with it.
  const ended = useCallback(() => {
    if (gliding.current && camera.heading() === undefined) settle(false)
  }, [camera, settle])
  useOnViewportChange({ onStart: ended, onEnd: ended })

  const fit = useCallback(
    (animate: boolean, step: boolean) => {
      const { stepKey: key, focus: parts } = latest.current
      const duration = animate && !prefersStillness() ? STEP_MS : 0
      // Only a step frames its parts. The first frame fits the whole board, even when a walkthrough already plays.
      const rects = step && key !== undefined ? parts.map(rectOf).filter((r): r is Rect => r !== undefined) : []
      const focusBox = box(rects)
      const framing = focusBox ? { box: focusBox, padding: 0.25, maxZoom: 1 } : { readable: true }
      // A step whose targets are in view and readable moves nothing, not even when a glide to another step is still in
      // flight: that glide is already on its way to a frame that shows them. In view is not enough in the far view: a
      // part too small there to carry its own name is a speck, so the step frames its parts when that makes each of
      // them carry its name, leaves the far view, or brings them a quarter closer or more. The parts of a step are always fully in frame, at the zoom that
      // fits them and at most 100 percent. A step that names no parts is the whole board: it moves only when part of the
      // board is out of view, and fitting the whole board in the far view is deliberate: it is the overview.
      const going = camera.heading()
      const now = going ?? flow.getViewport()
      const still = () => {
        // The glide in flight ends when it lands. Without one, the camera is at rest already.
        if (!going) settle(false)
      }
      if (step && focusBox && boxInView(now, camera.size(), focusBox) && !(specks(now, rects) && helps(now, camera.preview(framing), rects))) return still()
      if (step && !focusBox && boxInView(now, camera.size(), camera.limits().bounds)) return still()
      // A frame the camera is at already, or already heading for, is no move at all.
      if (step && same(now, camera.preview(framing))) return still()
      camera.frame(framing, duration)
      settle(duration > 0, duration)
      framed.current = map ? map.getBoundingClientRect() : undefined
    },
    [camera, map, rectOf, flow, settle],
  )

  // The first frame waits for the map to have a size.
  useEffect(() => {
    if (started.current || !map || width === 0 || height === 0) return
    started.current = true
    fit(false, false)
    // A walkthrough that started with the board, before the map had a size, is framed now, at once: the opening has no glide.
    shown.current = latest.current.stepKey
    if (shown.current !== undefined) fit(false, true)
    // On a phone, a board opened for the first time whose whole is in the far view opens on the Overview, which lists
    // everything grouped. A view the reader has chosen before wins, and the Map tab still shows the far view.
    const overview = phone && boardId !== undefined && stepKey === undefined && !hasRememberedView(boardId) && flow.getViewport().zoom < FAR_ENTER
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
    if (!started.current || shown.current === stepKey) return
    const before = shown.current
    shown.current = stepKey
    // A walkthrough that ends frames the whole board.
    if (before === undefined && stepKey === undefined) return
    fit(true, true)
  }, [stepKey, fit])

  // A notice that comes, or grows, while a step shows can cover its parts. A view that showed them, or the whole board for a
  // step that names none, before the notice is framed again the way the step is, and moves nothing when they still clear
  // it. A view the reader moved, or a card in hand, is left alone.
  const covered = useRef(top)
  useEffect(() => {
    const before = covered.current
    covered.current = top
    if (!started.current || stepKey === undefined || top <= before || busy.current) return
    const rects = latest.current.focus.map(rectOf).filter((r): r is Rect => r !== undefined)
    const targets = box(rects) ?? camera.limits().bounds
    const room = { ...camera.size(), top: before }
    if (!boxInView(camera.heading() ?? flow.getViewport(), room, targets)) return
    fit(true, true)
  }, [top, stepKey, fit, camera, flow, rectOf])

  // A new size of the map, such as the sidebar opening, closing, or changing width, keeps what is in the middle of the
  // view where it was. The zoom stays unless the new limits ask for another one. A view still fitted is fitted again.
  const keepMiddle = useCallback(() => {
    if (!map) return
    const now = map.getBoundingClientRect()
    const before = framed.current
    framed.current = now
    if (!before || sameSize(before, now)) return
    // A view the reader has not moved since it was fitted is fitted again, or already was.
    if (camera.refit()) return
    const view = flow.getViewport()
    camera.move({ x: view.x + (now.width - before.width) / 2, y: view.y + (now.height - before.height) / 2, zoom: view.zoom })
  }, [camera, flow, map])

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
 * When the limits change, after a drop or when the map changes size, a view that is now out of bounds glides back in.
 * React Flow keeps the user's own panning inside the limits, but it does not move a view that the limits moved past.
 */
export function KeepInLimits({ limits, opening }: { limits: Limits; opening: () => boolean }) {
  const flow = useReactFlow()
  const camera = useCamera()
  useEffect(() => {
    // A fitted view in a new room, or while the board is still opening, is fitted again. A view fitted before a card
    // moved is not: it is pulled back inside the limits like any other.
    if (camera.refit(opening()) === 'framed') return
    // A glide in flight is judged where it is going, so new limits in the same commit, such as the walkthrough bar
    // coming or going, never cut short a glide that lands inside them.
    const now = camera.heading() ?? flow.getViewport()
    const size = camera.size()
    if (size.width === 0 || size.height === 0) return
    const next = clampViewport(now, limits, size)
    const zoomed = Math.abs(next.zoom - now.zoom) > 1e-4
    const far = zoomed || Math.abs(next.x - now.x) > 0.5 || Math.abs(next.y - now.y) > 0.5
    if (!far) return
    // A view that still shows everything on the map stays where it is: a card dropped near the edge of a fitted map lands
    // under the pointer, and when the hint goes from under a fitted view, the view is not zoomed in. Only an empty margin
    // is past the new limits, or the zoom is a little under the lowest, and the reader's next move takes it in.
    const b = limits.bounds
    const shows =
      b.x * now.zoom + now.x >= 0 &&
      b.y * now.zoom + now.y >= 0 &&
      (b.x + b.width) * now.zoom + now.x <= size.width &&
      (b.y + b.height) * now.zoom + now.y <= size.height
    if (shows && now.zoom <= next.zoom) return
    camera.move(next, prefersStillness() ? 0 : GLIDE_MS)
  }, [limits, flow, camera, opening])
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
  const map = useStore((s) => s.domNode)
  useEffect(() => {
    if (!map) return
    const mac = /Mac/i.test(navigator.platform)
    // When the last swipe event came. A fast flick sends large whole deltas, which must not turn into a zoom half way.
    let swiped = Number.NEGATIVE_INFINITY
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element | null)?.closest('.nowheel')) return
      event.preventDefault()
      event.stopImmediatePropagation()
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
  }, [map, flow, camera])
  return null
}

/** Zoom at and above which every connection label shows on a crowded map. */
export const LABELS_ZOOM = 0.9

/**
 * Sets `--label-scale` and `--title-scale` on the map so card titles and line labels never draw under 11 px on screen
 * at any detail level, and the title of a title-only card at `TITLE_LEVEL_PX`, and `data-label-step` to the label
 * scale in tenths. Writes only when the quantized step changes, so zooming never triggers redundant style recalculations.
 */
export function LabelScale({ detail }: { detail: DetailLevel }) {
  const map = useStore((s) => s.domNode)
  const store = useStoreApi()
  useLayoutEffect(() => {
    if (!map) return
    let lastLabel = ''
    let lastTitle = ''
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
      const nextTitle = (detail === 'title' ? titleScale(zoom, TITLE_LEVEL_PX) : titleScale(zoom)).toFixed(1)
      if (nextTitle !== lastTitle) {
        lastTitle = nextTitle
        map.style.setProperty('--title-scale', nextTitle)
      }
    }
    apply(store.getState().transform[2])
    return store.subscribe((state, prev) => {
      if (state.transform[2] !== prev.transform[2]) apply(state.transform[2])
    })
  }, [map, store, detail])
  return null
}

/**
 * Reports the map's detail level (`full`, `title`, or `far`). Opening a board picks the level from its fit zoom alone
 * (never from an earlier board's state); later zoom changes apply hysteresis at both boundaries so a small resize does
 * not flip the level back and forth. Only a crossing renders.
 */
export function DetailMode({ onChange }: { onChange: (detail: DetailLevel) => void }) {
  const store = useStoreApi()
  useLayoutEffect(() => {
    let detail: DetailLevel = detailFor(store.getState().transform[2])
    onChange(detail)
    return store.subscribe((state, prev) => {
      if (state.transform[2] === prev.transform[2]) return
      const next = nextDetail(detail, state.transform[2])
      if (next === detail) return
      detail = next
      onChange(detail)
    })
  }, [store, onChange])
  return null
}

/**
 * Reports whether connection labels step back on a crowded map below `LABELS_ZOOM`.
 * Uncrowded boards keep every line label shown across both `full` and `title` levels.
 */
export function LabelMode({ crowded, onChange }: { crowded: boolean; onChange: (quiet: boolean) => void }) {
  const near = useStore((s) => s.transform[2] >= LABELS_ZOOM)
  const quiet = !near && crowded
  useLayoutEffect(() => onChange(quiet), [quiet, onChange])
  return null
}
