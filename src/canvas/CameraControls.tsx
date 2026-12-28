import { useOnViewportChange, useOptionsStore, useReactFlow, useReactFlowStoreApi, useViewportStore, type CoordinateExtent, type Viewport } from '@xyflow/react'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { isThing, playingOf, type Selection } from '../app/state'
import { useAppStore, useAppStoreApi } from '../app/store'
import { sidebarShown, useUi, useUiApi } from '../app/ui'
import { onMid, onSmall, useMid } from '../app/useMid'
import { hasRememberedView, writeHash } from '../app/view'
import type { Rect } from '../layout/geometry'
import {
  aroundFrame,
  comingSidebar,
  dragExtent,
  dragLimits,
  dragStep,
  easeOut,
  freeWidth,
  noticeRoom,
  overlays,
  partsOffScreen,
  revealFrame,
  shiftBesideDrawer,
  stepFrame,
  viewportFor,
  zoomAround,
  type Edges,
} from './camera'
import { GLIDE_MS, prefersStillness, SIDEBAR_MOVES, useCamera, type Camera as CameraApi, type SidebarMove } from './cameraContext'
import { lastInputWasKeyboard } from '../app/inputMode'
import { boundsOf } from './bundleFrame'
import { DUR } from '../app/motion'
import { EASE_OUT } from '../app/curves'
import { LitContext } from './litLabels'
import { choosePlace, coverOf, PLACES, underStep, type Cover, type Place } from './walkPlace'
import { uncoveredArea, type Limits, type MapArea } from './framing'
import { detailFor, detailOnTheWay, FAR_ENTER, labelScale, labelStep, type DetailLevel } from './far'

/** No limit for React Flow's own gesture. */
const ANYWHERE: CoordinateExtent = [
  [-Infinity, -Infinity],
  [Infinity, Infinity],
]
/** How long the camera glides to a walkthrough step. */
const STEP_MS = 300
/** How long past its duration a step's glide may run before the map says it settled anyway: a backstop only. */
const BACKSTOP_MS = 250
/** How long the camera glides to uncover a part for the sidebar drawer: as long as the drawer takes to slide in. */
const DRAWER_MS = DUR.long
/** How long a change of the map's size waits before it keeps the middle of the view. */
const RESIZE_MS = 150

const sameSize = (a: { width: number; height: number } | undefined, b: { width: number; height: number }) =>
  a !== undefined && Math.round(a.width) === Math.round(b.width) && Math.round(a.height) === Math.round(b.height)

/** The walkthrough bar, while one plays. */
const barOf = (map: Element | null) => map?.closest('main')?.querySelector<HTMLElement>('[data-covers-map]')

/** The size of the map, as it will be once a sidebar that slides in over it has landed. */
function landedSize(map: Element) {
  const { width, height } = map.getBoundingClientRect()
  return { width: width - comingSidebar(), height }
}

/** Whether two viewports are the same view, under a pixel apart. */
const same = (a: Viewport, b: Viewport) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.zoom - b.zoom) <= 1e-3

/** The box that a connection or a bundle is read by on the page: its label or count, else its line. */
function drawnOf(selection: Selection): DOMRect | undefined {
  if (selection.type !== 'relationship' && selection.type !== 'bundle') return undefined
  const key = CSS.escape(selection.id)
  const [name, line] =
    selection.type === 'relationship'
      ? [`[data-label][data-edge="${key}"]`, `g[data-edge="${key}"] .react-flow__edge-path`]
      : [`[data-unit="${key}"] button`, `[data-unit="${key}"] path`]
  // One with no label, or none laid out, is found by its line.
  return [name, line].map((q) => document.querySelector(q)?.getBoundingClientRect()).find((r) => r && (r.width > 0 || r.height > 0))
}

/**
 * The view that pans a chosen thing clear of the panel or the drawer, just far enough, or nothing when it does not lie under
 * it. It never zooms and never moves up or down. It works from where the camera is going, so asking twice moves once.
 */
function viewBeside(camera: CameraApi, flow: { getViewport(): Viewport }, selection: Selection): Viewport | undefined {
  const view = camera.heading() ?? flow.getViewport()
  const map = document.querySelector('.react-flow')?.getBoundingClientRect()
  const box = camera.boxOf(selection)
  if (!map || !box) return undefined
  const spanOf = (r: Rect) => ({ left: r.x * view.zoom + view.x, right: (r.x + r.width) * view.zoom + view.x })
  let span = spanOf(box)
  let whole: typeof span | undefined
  if (selection.type === 'relationship' || selection.type === 'bundle') {
    const drawn = drawnOf(selection)
    if (!drawn) return undefined
    // What is drawn is read where it is now, and then seen as the camera will show it.
    const at = flow.getViewport()
    const x = (screen: number) => ((screen - map.left - at.x) / at.zoom) * view.zoom + view.x
    // The cards at both ends clear the panel with the label when the zoom leaves room for all three.
    whole = span
    span = { left: x(drawn.left), right: x(drawn.right) }
  }
  const dx = shiftBesideDrawer(span, uncoveredArea(camera.size()), whole)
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
  const ui = useUiApi()
  const asked = useUi((u) => u.asked)
  const answered = useRef(asked)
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
      // A press moves nothing. Once the panel is open, one that opened by itself only uncovers the thing (below), and so
      // does one that opens for a choice made with the panel shut.
      const u = ui.store.getState()
      if (u.byItself ? picked || selection.type !== 'component' : picked && !sidebarShown(u, onMid())) return
      const area = camera.size()
      const narrow = width > 0 && width < 600
      if (selection.type === 'relationship') {
        const r = board.relationships.find((x) => x.id === selection.id)
        const ends = r ? boundsOf([rectOf(r.from), rectOf(r.to)]) : undefined
        if (!ends) return
        if (!narrow) {
          // At mid width the open drawer may lie over the line or its label: pan, never zoom, just clear of it.
          const next = area.right ? viewBeside(camera, flow, selection) : undefined
          if (next) camera.pull(next, prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
          return
        }
        camera.pull(camera.preview({ box: ends, padding: 0.25, maxZoom: 0.9 }))
        return
      }
      // A bundle and a box are framed only on a narrow map.
      if (selection.type === 'bundle' || selection.type === 'group') {
        const box = camera.boxOf(selection)
        if (box && narrow) camera.pull(camera.preview({ box, padding: 0.12, maxZoom: 1 }))
        return
      }
      const node = rectOf(selection.id)
      if (!node) return
      // Where the camera is going, such as beside a panel that opens in the same moment.
      const view = camera.heading() ?? flow.getViewport()
      const { x, zoom } = view
      // A card picked on the map is under the pointer already, so the view stays put.
      // Only a card under the sidebar drawer moves.
      if (selection.type === 'component' && picked && (node.x + node.width) * zoom + x <= freeWidth(area)) return
      const next = viewportFor(view, area, node, narrow)
      // The card glides left as the drawer slides in, one motion for the two.
      if (next) camera.pull(next, !area.right || prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
    },
    [selection, board, camera, flow, width, rectOf, ui],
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

  // A panel that opens by itself, or is asked for again, moves the map only as far as it would hide the chosen thing.
  useEffect(() => {
    if (answered.current === asked) return
    answered.current = asked
    if (!ui.store.getState().byItself || !selection || selection.type === 'board' || holding.current) return
    const next = viewBeside(camera, flow, selection)
    const duration = prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS
    if (next) camera.glide(duration, easeOut, () => camera.pull(next, duration))
  }, [asked, selection, camera, flow, ui])

  // The sidebar drawer opening over a part that is already selected.
  useEffect(() => {
    if (drawer && !ui.store.getState().byItself) reveal(pickedKey.current === key)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new reveal starts only when the drawer opens or closes
  }, [drawer])

  return null
}

/**
 * The tool bar stands in the middle of the map that the panel leaves, and glides there in step with the panel, from where it
 * was. A map left too narrow for it beside the zoom bar lifts it, on the same glide.
 */
function useToolsGlide(map: Element | null) {
  const ui = useUiApi()
  const mid = useMid()
  const shown = useUi((u) => sidebarShown(u, mid))
  const from = useRef<DOMRect>(undefined)
  const slide = useRef<Animation>(undefined)
  const bar = useCallback(() => map?.querySelector<HTMLElement>('[role="toolbar"][aria-label="Whiteboard tools"]'), [map])
  // Where the bar stands, read as the store changes, before the page does.
  useEffect(
    () =>
      ui.store.subscribe((now, before) => {
        const moves = now.view === 'map' && before.view === 'map' && !now.drawerInstant && sidebarShown(now, onMid()) !== sidebarShown(before, onMid())
        if (moves) from.current = bar()?.getBoundingClientRect()
      }),
    [ui, bar],
  )
  useLayoutEffect(() => {
    const el = bar()
    const was = from.current
    from.current = undefined
    if (!el || was === undefined) return
    slide.current?.cancel()
    if (lastInputWasKeyboard() || prefersStillness() || typeof el.animate !== 'function') return
    const now = el.getBoundingClientRect()
    slide.current = el.animate([{ translate: `${was.left - now.left}px ${was.top - now.top}px` }, { translate: '0 0' }], {
      duration: shown ? DUR.long : DUR.base,
      easing: EASE_OUT,
    })
  }, [shown, bar])
}

/**
 * Frames the map in the room that notices and the controls at the bottom leave free. The first frame shows the whole
 * board. Every start and every step of a walkthrough glides to the middle of that room with the step's parts, from the
 * parts and the room alone, so a restart shows the same view; a step that names no parts is the whole board. A step's
 * view follows the room while the reader leaves it alone. A resize of the map fits a view the reader has not moved
 * again, and otherwise keeps the middle of the view, once nothing is held.
 * A map that comes to the front from the Overview is in its place before it shows, with no glide: on the thing that was
 * chosen there, on the step that plays, or where the reader left it.
 * Once the first frame is placed, the map carries `data-opened="map"` or `data-opened="overview"`, the view the board opened on, and it keeps that
 * for good. A board opened on a view the reader chose before has it as soon as the map exists, since its first frame
 * waits for a map that is in front.
 * While the camera glides, the map carries `data-camera="gliding"`, and `data-camera="settled"` once it rests, so a
 * test waits on that state and never on a clock.
 */
export function Camera({
  playing,
  room,
  step: shownStep,
  dragging,
  unsettled,
  rectOf,
}: {
  /** The walkthrough that shows a step: a new object at every start and step. */
  playing: object | undefined
  /** The room the overlays take at each side of the map. */
  room: { top?: number; bottom?: number; right?: number }
  /** The step that shows: its number, the parts the camera frames, and all that the step lights. */
  step: { index: number; focusParts: readonly string[]; lit: ReadonlySet<string> } | undefined
  dragging: boolean
  /** A card is in hand, or the map has not drawn where it was let go. */
  unsettled: boolean
  rectOf: (id: string) => Rect | undefined
}) {
  const camera = useCamera()
  const flow = useReactFlow()
  const ui = useUiApi()
  const store = useAppStoreApi()
  const boardId = useAppStore((s) => s.board?.id)
  const inFront = useUi((u) => u.view === 'map')
  const thing = useAppStore((s) => (isThing(s.selection) ? s.selection : undefined))
  const map = useOptionsStore((s) => s.domNode)
  useToolsGlide(map)
  const width = useViewportStore((s) => s.width)
  const height = useViewportStore((s) => s.height)
  const drawer = useUi((u) => u.drawer)
  const byItself = useUi((u) => u.byItself)
  /** Where the view was left as the docked panel last came or went, and where it was before: the way back goes there. */
  const beside = useRef<{ at: Viewport; to: Viewport }>(undefined)
  /** A panel closed over a fitted view while the map was unsettled, so the fit waits for the drop to be drawn. */
  const owed = useRef(false)
  const unready = useRef(unsettled)
  /** Where the glide to the fit that follows a closing panel leads. */
  const closingTo = useRef<Viewport>(undefined)
  const latest = useRef({ playing, shownStep, inFront })
  /** The walkthrough step that was framed last. It stays through the time that a chosen thing puts it aside. */
  const shown = useRef<object | undefined>(undefined)
  /** What the map was on when it was last in front. */
  const seen = useRef<{ playing: object | undefined; thing: Selection | undefined }>({ playing, thing })
  const behind = useRef(false)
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
    latest.current = { playing, shownStep, inFront }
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
  // Version 13 reports no start for a move the camera makes itself, so a move that takes the camera over is seen in the view.
  const { viewportStore } = useReactFlowStoreApi()
  useEffect(() => viewportStore.subscribe((state, prev) => state.transform !== prev.transform && ended()), [viewportStore, ended])

  const lit = useContext(LitContext)
  /**
   * Makes the move of the map that `run` asks for, and takes other animations along: at every frame of the map each is as
   * far on its way, on one clock. Left to itself the browser starts them only once it has drawn a frame, and after a long
   * one the map is far ahead. A glide that is cut short leaves them to finish by themselves.
   */
  const glideWith = useCallback(
    (others: readonly (Animation | undefined)[], duration: number, run: () => void) => {
      const slides = others.filter((slide) => slide !== undefined)
      for (const slide of slides) slide.currentTime = 0
      // A glide that another replaces still runs once more, and a time would bring a cancelled animation back to life.
      const put = (time: number) => slides.forEach((slide) => slide.playState !== 'idle' && (slide.currentTime = time))
      const start = performance.now()
      let asked = false
      camera.glide(
        duration,
        (time) => {
          asked = true
          put(time * duration)
          return easeOut(time)
        },
        run,
      )
      // The map takes its last step without asking for the curve, and that can be its first when a frame is that long. The
      // time alone does not tell the last step: on a slow machine the map sets off long after `start`.
      const stop = viewportStore.subscribe((state, before) => {
        if (state.transform === before.transform) return
        if (asked) {
          asked = false
          return
        }
        if (performance.now() - start < duration) return
        stop()
        put(duration)
      })
    },
    [camera, viewportStore],
  )

  /** The walkthrough bar on its way to where it is laid out, and where that was before the change that is under way. */
  const slide = useRef<Animation | undefined>(undefined)
  const laid = useRef<Edges | undefined>(undefined)
  useEffect(() => {
    laid.current = map ? overlays(map.parentElement ?? map)[0] : undefined
  })
  /** Glides the bar to where it is laid out now from where it is drawn, on its way to another place too. Returns that glide. */
  const glideBar = useCallback(
    (duration: number): Animation | undefined => {
      const bar = barOf(map)
      const now = map && overlays(map.parentElement ?? map)[0]
      if (!bar || !now) return undefined
      const was = laid.current ?? now
      const [dx = 0, dy = 0] = getComputedStyle(bar)
        .translate.split(' ')
        .map((way) => parseFloat(way) || 0)
      slide.current?.cancel()
      slide.current = undefined
      laid.current = now
      const [x, y] = [was.left - now.left + dx, was.bottom - now.bottom + dy]
      if (duration === 0 || Math.hypot(x, y) < 1 || typeof bar.animate !== 'function') return undefined
      slide.current = bar.animate([{ translate: `${x}px ${y}px` }, { translate: '0 0' }], { duration, easing: EASE_OUT })
      return slide.current
    },
    [map],
  )

  /** Puts the walkthrough bar in its place for this step, seen as the camera will frame it with the bar there. */
  const placeBar = useCallback(
    (rects: readonly Rect[]) => {
      const bar = barOf(map)
      const world = lit.world
      const walked = latest.current.shownStep
      if (!map || !bar || !world || !walked) return
      const under = underStep(
        world,
        [...walked.lit].map(rectOf).filter((r): r is Rect => r !== undefined),
        (id) => lit.get(id)?.spot,
      )
      const was = PLACES.find((p) => p === bar.dataset.place) ?? 'bottom'
      // The first step starts from home, so a walkthrough opens on the same view every time it is played.
      const current = walked.index === 0 ? 'bottom' : was
      bar.style.setProperty('--notice-room', `${noticeRoom(map)}px`)
      const covers = {} as Record<Place, Cover>
      for (const place of PLACES) {
        bar.dataset.place = place
        const view = camera.preview(stepFrame(rects, camera.size()) ?? { fromNear: true })
        const box = { x: bar.offsetLeft, y: bar.offsetTop, width: bar.offsetWidth, height: bar.offsetHeight }
        covers[place] = coverOf(box, view, under)
      }
      bar.dataset.place = choosePlace(current, covers)
    },
    [camera, map, lit, rectOf],
  )

  const fit = useCallback(
    (animate: boolean, step: boolean, newStep = false) => {
      const { playing: walking, shownStep: walked } = latest.current
      const duration = animate && !prefersStillness() ? STEP_MS : 0
      // Only a step frames its parts. The first frame fits the whole board, even when a walkthrough already plays.
      const rects = step && walking ? (walked?.focusParts ?? []).map(rectOf).filter((r): r is Rect => r !== undefined) : []
      // The bar takes its place once for each step, before the step is framed. A reframe keeps it where it is.
      const moved = step && walking !== undefined && newStep
      if (moved) placeBar(rects)
      const bar = moved ? glideBar(duration) : undefined
      // A step that names no parts is the whole board: the overview, in the far view if need be.
      const framing = stepFrame(rects, camera.size()) ?? { fromNear: step }
      // A frame the camera is at already, or already heading for, is no move at all.
      const going = camera.heading()
      const next = camera.preview(framing)
      if (step && same(going ?? flow.getViewport(), next)) {
        stepView.current = next
        // The glide in flight ends when it lands. Without one, the camera is at rest already.
        if (!going) settle(false)
        return
      }
      if (bar) glideWith([bar], duration, () => (stepView.current = camera.frame(framing)))
      else stepView.current = camera.frame(framing, duration)
      settle(duration > 0, duration)
      framed.current = map ? landedSize(map) : undefined
    },
    [camera, map, rectOf, flow, settle, placeBar, glideBar, glideWith],
  )

  /** Frames the step again in the room as it is now, unless the reader has moved the view. Returns whether it did. */
  const reframe = useCallback(
    (animate = true) => {
      const view = stepView.current
      if (!latest.current.playing || !view || !same(camera.heading() ?? flow.getViewport(), view)) return false
      fit(animate, true)
      return true
    },
    [fit, camera, flow],
  )

  const joinedTo = useCallback(
    (part: Selection) => {
      const id = part.type === 'component' ? part.id : undefined
      const lines = store.getState().board?.relationships ?? []
      return lines.filter((r) => r.from === id || r.to === id).map((r) => (r.from === id ? r.to : r.from))
    },
    [store],
  )
  /** Puts the map on a thing that was chosen away from it, at once: a part with the parts it is joined to, or both ends of a line. */
  const frameThing = useCallback(
    (chosen: Selection) => {
      const part = chosen.type === 'component' ? rectOf(chosen.id) : undefined
      const box = part ?? camera.boxOf(chosen)
      if (!box) return
      camera.frame(
        part
          ? aroundFrame(
              part,
              joinedTo(chosen)
                .map(rectOf)
                .filter((r): r is Rect => r !== undefined),
              camera.size(),
            )
          : stepFrame([box], camera.size()),
      )
      settle(false)
      framed.current = map ? landedSize(map) : undefined
    },
    [camera, map, rectOf, settle, joinedTo],
  )

  // The first frame waits for the map to have a size.
  useEffect(() => {
    if (started.current || !map || width === 0 || height === 0) return
    started.current = true
    fit(false, false)
    // A walkthrough that started with the board, before the map had a size, is framed now, at once: the opening has no glide.
    shown.current = latest.current.playing
    if (shown.current) fit(false, true, true)
    else if (thing) frameThing(thing)
    // The first frame shows what was chosen or played away from the map. A map that is in front by now has seen it.
    seen.current = { playing: latest.current.playing, thing }
    behind.current = !latest.current.inFront
    // In a very small window, a board opened for the first time whose whole is in the far view opens on the Overview, which
    // lists everything grouped. A view the reader has chosen before wins, and the Map tab still shows the far view.
    const overview = onSmall() && boardId !== undefined && !shown.current && !hasRememberedView(boardId) && flow.getViewport().zoom < FAR_ENTER
    if (overview) {
      // Going to the Overview shuts the drawer. One that the user opened while the map was loading stays open.
      const { drawer } = ui.store.getState()
      ui.setViewState('overview')
      if (drawer) ui.store.setState({ drawer })
      writeHash('overview', false, boardId)
    }
    // Says which view the first frame chose, so a test waits on that and never on a clock.
    if (!map.hasAttribute('data-opened')) map.setAttribute('data-opened', overview ? 'overview' : ui.store.getState().view)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the first frame decides
  }, [map, width, height, fit])

  // A notice that comes or goes, a drawer, or a bar that changes height moves the middle of the free room.
  useEffect(() => {
    if (!latest.current.inFront) return
    if (!busy.current) reframe()
    else waiting.current = true
  }, [room.top, room.bottom, room.right, drawer, reframe])

  // A new size of the map, such as the sidebar opening, closing, or changing width, keeps what is in the middle of the
  // view where it was. The zoom stays unless the new limits ask for another one. A view still fitted is fitted again.
  const keepMiddle = useCallback(
    (animate = true) => {
      // Behind the Overview the map has another width, which nobody sees.
      if (!map || !latest.current.inFront) return
      const now = landedSize(map)
      const before = framed.current
      framed.current = now
      if (reframe(animate) || !before || sameSize(before, now)) return
      // A view the reader has not moved since it was fitted is fitted again, or already was.
      if (camera.refit()) return
      const view = camera.heading() ?? flow.getViewport()
      const was = beside.current
      const kept = was !== undefined && same(view, was.at)
      const at = camera.pull({ x: view.x + (now.width - before.width) / 2, y: view.y + (now.height - before.height) / 2, zoom: view.zoom })
      // A sidebar that only changes its width leaves the way back as it is.
      if (kept) beside.current = { at, to: was.to }
    },
    [camera, flow, map, reframe],
  )

  useEffect(() => {
    behind.current ||= !inFront
    // Until the first frame, a step waits for it: the first frame frames the step that plays then.
    if (!started.current || !inFront) return
    const arrived = behind.current
    const was = seen.current
    behind.current = false
    seen.current = { playing, thing }
    const again = playing === shown.current
    const ended = shown.current !== undefined && !store.getState().walkthrough
    shown.current = ended ? undefined : (playing ?? shown.current)
    if (arrived) {
      // A glide that the reader left in the middle is over when they come back.
      const going = camera.heading()
      if (going) camera.pull(going)
      if (playing && !again) fit(false, true, true)
      else if (thing && thing !== was.thing) frameThing(thing)
      else if (ended && !thing) fit(false, true)
      else keepMiddle(false)
      return
    }
    // The map stays where it is for a thing that is chosen, whether that puts the walkthrough aside or ends it.
    if (playing === was.playing || (!playing && thing)) return
    // A step that comes back from aside keeps its bar where it was. A walkthrough that ends frames the whole board.
    fit(true, true, !again)
  }, [playing, thing, inFront, fit, frameThing, keepMiddle, camera, store])

  // A drawer that opens by itself covers the map and moves nothing.
  useEffect(() => {
    if (byItself && onMid()) camera.stay()
  }, [byItself, camera])

  /**
   * A panel has closed over a view that the reader has not moved: the whole board is framed in the room there is now. After
   * a key there is no glide, and what frames the board in the same moment, such as Space, goes first.
   */
  const fitClosed = useCallback(
    (others: readonly (Animation | undefined)[], duration: number) => {
      const run = () => glideWith(others, duration, () => (closingTo.current = camera.frame({}, duration)))
      if (duration > 0) run()
      else
        queueMicrotask(() => {
          // A movement on the way, such as one of Space, goes on to the fit of the room there is now.
          if (camera.riding()) camera.ride('fit')
          else run()
        })
    },
    [camera, glideWith],
  )

  // A press stops the map, so nothing moves under the pointer. Let go without a drag or a new panel, a glide to the fit
  // of a closed panel goes on.
  useEffect(() => {
    if (!map) return
    let cut = false
    let timer: number | undefined
    const down = (event: PointerEvent) => {
      // As on the map itself: the left button, and the middle one, which drags it. Not a control on the map.
      if (event.button > 1 || !(event.target as Element).closest('.react-flow__renderer, [data-draw-surface]')) return
      // Told by where the glide leads, not by the time: on a slow machine it sets off late and lands late.
      const going = camera.heading()
      cut = camera.stopGlide() && going !== undefined && closingTo.current !== undefined && same(going, closingTo.current)
    }
    const cancel = () => {
      cut = false
    }
    const up = () => {
      if (!cut) return
      cut = false
      // After the click, which may open a panel.
      timer = window.setTimeout(() => {
        if (!sidebarShown(ui.store.getState(), onMid()) && camera.unmoved()) fitClosed([], prefersStillness() ? 0 : DRAWER_MS)
      })
    }
    // Ahead of the map's own listeners, which end the glide themselves.
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
    }
  }, [map, camera, ui, fitClosed])

  // The drawer closes over the map, which keeps its size. A page or a narrower window that shuts it says so at once.
  const drawerWas = useRef(drawer)
  useEffect(() => {
    const was = drawerWas.current
    drawerWas.current = drawer
    const { view, drawerInstant } = ui.store.getState()
    if (!was || drawer || drawerInstant || view !== 'map' || !onMid()) return
    if (playingOf(store.getState()) || !camera.unmoved()) return
    if (unready.current) owed.current = true
    else fitClosed([], prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
  }, [drawer, ui, store, camera, fitClosed])

  // The docked sidebar opening or closing: the view goes where it would end up, in step with the panel. For a panel that
  // opens by itself the map keeps its place instead, so every box stays where it is on the screen. A panel that closes
  // gives a view that the reader has not moved the fit of the wider map. A view that they have moved stays, unless the
  // panel took it along as it came and it was not moved since: then it goes back to where it was.
  useEffect(() => {
    const main = map?.closest('main')
    if (!main) return
    const move = (event: Event) => {
      const { closes, byItself, duration, slide } = (event as CustomEvent<SidebarMove>).detail
      if (!started.current || ui.store.getState().view !== 'map') return
      const walking = playingOf(store.getState()) !== undefined
      const unmoved = camera.unmoved()
      const fits = closes && !walking && unmoved
      const view = camera.heading() ?? flow.getViewport()
      // Where a moved view goes: back to where it was, if it was not moved since. A panel that closes otherwise leaves it,
      // and one that opens takes it along (`keepMiddle`).
      const back = beside.current && same(view, beside.current.at) ? beside.current.to : closes ? view : undefined
      beside.current = { at: view, to: view }
      owed.current = fits && unready.current
      // Also with a card still in hand, as it is let go: the new size is taken as seen, so nothing moves for it later.
      if (owed.current || (!fits && (byItself || (!walking && !unmoved && back && same(back, view))))) {
        const before = framed.current
        const now = landedSize(map as Element)
        framed.current = now
        camera.stay(before ? now.width - before.width : 0)
        glideBar(duration)
        return
      }
      if (busy.current) return
      // The map sets off now and waits for no frame. A fitted view is fitted again as soon as the map reports its new size,
      // and by then the glide must be on its way, or there is nothing left to glide.
      // The middle of the map moves, so the walkthrough bar goes along with the panel.
      const others = [slide, glideBar(duration)]
      if (fits) {
        framed.current = landedSize(map as Element)
        fitClosed(others, duration)
        return
      }
      glideWith(others, duration, () => {
        if (walking || unmoved || !back) return keepMiddle()
        framed.current = landedSize(map as Element)
        beside.current = { at: camera.pull(back), to: view }
      })
    }
    main.addEventListener(SIDEBAR_MOVES, move)
    return () => main.removeEventListener(SIDEBAR_MOVES, move)
  }, [map, ui, store, camera, flow, keepMiddle, glideBar, glideWith, fitClosed])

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

  // The fit that waited for the drop, unless the drop moved the view or a panel is back.
  useEffect(() => {
    unready.current = unsettled
    if (unsettled || !owed.current) return
    owed.current = false
    if (!sidebarShown(ui.store.getState(), onMid()) && camera.unmoved()) fitClosed([], prefersStillness() || lastInputWasKeyboard() ? 0 : DRAWER_MS)
  }, [unsettled, ui, camera, fitClosed])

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
  const hidden = useUi((u) => u.view === 'overview')
  const judged = useRef<{ width: number; height: number }>(undefined)
  useEffect(() => {
    if (hidden) return
    // A fitted view in a new room, or while the board is still opening, is fitted again. A view fitted before a card
    // moved is not: it is pulled back inside the limits like any other.
    if (camera.refit(opening()) === 'framed') return
    // While the sidebar slides in, the limits are still those of the wide map, and the view is on its way to the narrow one.
    // The map takes its new size as the sidebar lands.
    if (comingSidebar() > 0) return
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
    // `limits` says that they changed. They are those of the last render, and the view may have another zoom by now.
    const next = camera.inside(now)
    if (next) camera.pull(next, prefersStillness() ? 0 : GLIDE_MS)
  }, [limits, flow, camera, opening, hidden])
  return null
}

/** What a press on the map holds: the point of the map under the pointer, and where the pointer was last. */
interface Grip {
  pointer: number
  middle: boolean
  point: { x: number; y: number }
  at: { x: number; y: number }
  area: MapArea
}

/**
 * A drag of the map, that keeps a part of the board in sight (`dragLimits`). The point that was pressed stays under the
 * pointer, until a limit holds the map back. The main button is React Flow's own drag: it takes a view from this through its
 * extent. The middle button drags from anywhere, under every tool, where React Flow's drag would leave out the words of a line,
 * the drawings, and the whole map under a drawing tool. Two fingers move and zoom freely, and the map comes back into the limits when they let go.
 */
export function MapDrag({ parts }: { parts: readonly Rect[] }) {
  const flow = useReactFlow()
  const camera = useCamera()
  const { optionsStore } = useReactFlowStoreApi()
  const map = useOptionsStore((s) => s.domNode)
  const latest = useRef(parts)
  useLayoutEffect(() => {
    latest.current = parts
  })
  useEffect(() => {
    if (!map) return
    let grip: Grip | undefined
    // The limits, and what they were worked out for: a wheel can zoom during a drag.
    let limits: { zoom: number; parts: readonly Rect[]; area: MapArea; limit: ReturnType<typeof dragLimits> } | undefined
    let pinched = false
    const fingers = new Set<number>()
    const hold = (extent: CoordinateExtent) => optionsStore.getState().panZoom?.setTranslateExtent(extent)
    const press = (event: PointerEvent) => {
      if (event.pointerType === 'touch') fingers.add(event.pointerId)
      if (fingers.size > 1) {
        grip = undefined
        pinched = true
        return hold(ANYWHERE)
      }
      const middle = event.buttons === 4 && event.pointerType === 'mouse'
      if (event.buttons !== 1 && !middle) return
      const view = flow.getViewport()
      // A glide in flight stops where it is. React Flow stops it for its own drag.
      if (middle && camera.heading()) camera.move(view)
      const at = { x: event.clientX, y: event.clientY }
      grip = { pointer: event.pointerId, middle, point: { x: (at.x - view.x) / view.zoom, y: (at.y - view.y) / view.zoom }, at, area: camera.size() }
      if (middle) map.setAttribute('data-dragged', '')
    }
    const move = (event: PointerEvent) => {
      if (!grip || event.pointerId !== grip.pointer) return
      const view = flow.getViewport()
      const { point, at, area, middle } = grip
      if (!limits || limits.zoom !== view.zoom || limits.parts !== latest.current || limits.area !== area)
        limits = { zoom: view.zoom, parts: latest.current, area, limit: dragLimits(latest.current, view.zoom, area) }
      const wanted = { x: event.clientX - point.x * view.zoom, y: event.clientY - point.y * view.zoom }
      const next = dragStep(view, wanted, Math.hypot(event.clientX - at.x, event.clientY - at.y), limits.limit)
      grip.at = { x: event.clientX, y: event.clientY }
      if (middle) camera.move(next)
      else hold(dragExtent(next, area))
    }
    const drop = () => {
      grip = undefined
      map.removeAttribute('data-dragged')
    }
    const up = (event: PointerEvent) => {
      fingers.delete(event.pointerId)
      if (event.pointerId === grip?.pointer) drop()
      if (!pinched || fingers.size > 0) return
      pinched = false
      const back = camera.inside(flow.getViewport())
      if (back) camera.pull(back, prefersStillness() ? 0 : GLIDE_MS)
    }
    const leave = () => {
      fingers.clear()
      drop()
    }
    // The press is taken here, so React Flow does not drag as well and Windows does not start to scroll by itself.
    const take = (event: MouseEvent) => {
      if (event.button !== 1) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    map.addEventListener('pointerdown', press, true)
    map.addEventListener('mousedown', take, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', leave)
    return () => {
      leave()
      map.removeEventListener('pointerdown', press, true)
      map.removeEventListener('mousedown', take, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', leave)
    }
  }, [map, flow, camera, optionsStore])
  return null
}

/** A notch of a mouse wheel zooms by this many octaves, about 15 per cent: four or five notches take a fitted board to 100 per cent. */
const NOTCH_OCTAVES = 0.2
/** A pixel of a two-finger swipe zooms as a hundredth of a notch does, so a comfortable swipe goes as far as five notches. */
const PIXEL_OCTAVES = NOTCH_OCTAVES / 100
/** The most pixels one swipe event counts for, so the momentum after a quick swipe does not run away. */
const SWIPE_MOST = 40
/** The most one notch, pinch, or Cmd event may zoom: about 20 per cent either way. */
const STEP_MOST = Math.log2(1.2)
/** The least a notch with Shift moves the map sideways, in screen pixels: as far as a page scrolls for one. */
const NOTCH_PIXELS = 100
/** The furthest a swipe may move the board at once as it reaches the lowest zoom, in screen pixels. */
const JUMP_MOST = 8

/**
 * One axis of a wheel event in pixels, and whether it is a mouse notch, which is eased so the map does not jump. A trackpad
 * sends small steps, which are taken at once. A notch is strong however small its delta: the event says so, either by a delta
 * counted in lines or pages, or by a `wheelDelta` that is a multiple of 120 and not three times the delta, as a trackpad's is.
 */
function wheelAxis(delta: number, wheelDelta: number | undefined, mode: number): { pixels: number; notch: boolean } {
  const legacy = Math.abs(wheelDelta ?? 0)
  return {
    pixels: delta * (mode === 1 ? 100 / 3 : mode === 2 ? 800 : 1),
    notch: mode !== 0 || (legacy !== 0 && legacy % 120 === 0 && legacy !== Math.abs(3 * delta)),
  }
}

type AnyWheel = WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number }

/** How far a wheel event asks to zoom, in octaves, in or out, and whether that is eased. Only the vertical part counts. */
function wheelZoom(event: AnyWheel, mac: boolean): { octaves: number; notch: boolean } {
  const { pixels, notch } = wheelAxis(event.deltaY, event.wheelDeltaY, event.deltaMode)
  const within = (value: number, most: number) => Math.max(-most, Math.min(most, value))
  // A pinch on a trackpad arrives as Ctrl and wheel. On a Mac its deltas are small, as those of Cmd and a swipe are, so both count ten times.
  if (event.ctrlKey || event.metaKey) {
    const amplified = (mac && event.ctrlKey) || event.metaKey
    return { octaves: within(-pixels * 0.002 * (amplified ? 10 : 1), STEP_MOST), notch: notch && !(mac && event.ctrlKey) }
  }
  if (!notch) return { octaves: -within(pixels, SWIPE_MOST) * PIXEL_OCTAVES, notch }
  // A Mac notch is a few pixels and a fast spin of the wheel many: each is at least one notch and at most one step.
  return { octaves: -Math.sign(pixels) * Math.min(STEP_MOST, Math.max(NOTCH_OCTAVES, Math.abs(pixels) * PIXEL_OCTAVES)), notch }
}

/** How far a wheel event with Shift asks to move the view sideways, in screen pixels, and whether that is eased. A Mac already sends it as sideways. */
function wheelSideways(event: AnyWheel): { pixels: number; notch: boolean } {
  const across = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  const { pixels, notch } = across ? wheelAxis(event.deltaX, event.wheelDeltaX, event.deltaMode) : wheelAxis(event.deltaY, event.wheelDeltaY, event.deltaMode)
  return { pixels: notch ? Math.sign(pixels) * Math.max(NOTCH_PIXELS, Math.abs(pixels)) : pixels, notch }
}

/**
 * Every wheel and swipe over the map zooms at the pointer: up is in, down is out. With Shift it moves the map sideways, for a
 * mouse that has one wheel. The map moves up and down by a drag, never by the wheel. A sideways swipe without Shift does
 * nothing, and it is taken, so the browser does not turn the page back. A pinch and a swipe are taken at once. The notches of
 * a mouse lead the one movement of the zoom (`Camera.ride`), so a fast roll is one movement. All the way out the whole
 * board is framed, and the last step goes there in one straight glide. At both ends of the zoom the map rests. A press on
 * the map ends the movement where the map is.
 */
export function WheelZoom({ parts }: { parts: readonly Rect[] }) {
  const flow = useReactFlow()
  const camera = useCamera()
  const map = useOptionsStore((s) => s.domNode)
  const latest = useRef(parts)
  useLayoutEffect(() => {
    latest.current = parts
  })
  useEffect(() => {
    if (!map) return
    const mac = /Mac/i.test(navigator.platform)
    /** Where the notches lead with this one: on from where they led so far, or from the view when this one turns back. */
    const goal = (from: number, so: number, by: number) => (by < 0 ? Math.min(from, so) : Math.max(from, so)) + by
    const sideways = (event: WheelEvent) => {
      const { pixels, notch } = wheelSideways(event)
      if (pixels === 0) return
      const view = flow.getViewport()
      const so = camera.riding()
      const x = goal(view.x, so && Math.abs(so.zoom - view.zoom) < 1e-6 ? so.x : view.x, -pixels)
      const next = dragStep(view, { x, y: view.y }, Infinity, dragLimits(latest.current, view.zoom, camera.size()))
      if (notch && !prefersStillness()) camera.ride(next, 'notch')
      else camera.move(next)
    }
    const zoom = (event: WheelEvent) => {
      const { octaves, notch } = wheelZoom(event, mac)
      if (octaves === 0) return
      const view = flow.getViewport()
      const { minZoom, maxZoom } = camera.limits()
      // At or under the lowest zoom, as when the hint has gone from under a fitted view, there is nothing further out.
      if (octaves < 0 ? view.zoom <= minZoom + 1e-6 : view.zoom >= maxZoom - 1e-6) return camera.halt()
      const value = Math.log2(view.zoom)
      const to = Math.min(Math.log2(maxZoom), goal(value, Math.log2(camera.riding()?.zoom ?? view.zoom), octaves))
      const rect = map.getBoundingClientRect()
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      if (to <= Math.log2(minZoom)) {
        // The whole board, wherever the view was.
        const whole = camera.preview()
        const here = zoomAround(view, whole.zoom, point)
        // A swipe is taken at once too, but where that would throw the board across the map it glides there.
        const far = notch || Math.hypot(whole.x - here.x, whole.y - here.y) > JUMP_MOST
        if (!far || prefersStillness() || Math.abs(whole.zoom - view.zoom) < 1e-6) camera.frame()
        else camera.ride('fit', notch ? 'notch' : 'swipe')
      } else if (notch && !prefersStillness()) camera.ride(zoomAround(view, 2 ** to, point), 'notch')
      else camera.zoomAt(2 ** to, point)
    }
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element | null)?.closest('.nowheel')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      // The view does not move under a group in hand.
      if (map.closest('[data-carrying]')) return
      if (event.shiftKey && !event.ctrlKey && !event.metaKey) sideways(event)
      else zoom(event)
    }
    // The zoom buttons move the target instead.
    const onPress = (event: Event) => {
      if (!(event.target as Element).closest('[role="toolbar"]')) camera.halt()
    }
    map.addEventListener('wheel', onWheel, { capture: true, passive: false })
    map.addEventListener('pointerdown', onPress, true)
    return () => {
      camera.halt()
      map.removeEventListener('wheel', onWheel, { capture: true })
      map.removeEventListener('pointerdown', onPress, true)
    }
  }, [map, flow, camera])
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
      // A glide can dip into another level on its way.
      const next = detailOnTheWay(detail, state.transform[2], camera.heading()?.zoom)
      if (next === detail) return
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
    // Where the bar is laid out, not where it is drawn on its way to another place. It stands beside the box of the map.
    const covering = overlays(map.parentElement ?? map)
    const off = () => {
      const [x, y, zoom] = viewportStore.getState().transform
      return partsOffScreen(parts, camera.heading() ?? { x, y, zoom }, area, covering)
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
