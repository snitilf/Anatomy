import { DUR } from '../app/motion'
import type { Viewport } from '@xyflow/react'
import type { Selection } from '../app/state'
import type { StartEdgePan } from '../app/inHand'
import { createContext, useContext } from 'react'
import type { Rect } from '../layout/geometry'
import type { Scene } from '../whiteboard/geometry'
import type { Frame, Limits, MapArea } from './framing'
import type { RideFrom } from './ride'

/** Sent by the docked sidebar on `main` as it starts to open or close, with the time it takes in milliseconds. */
export const SIDEBAR_MOVES = 'sidebar-moves'
/**
 * What `SIDEBAR_MOVES` carries: whether the panel closes or opens, whether it had opened or opens by itself, how long the
 * move takes, and the panel's own animation, which the glide of the map takes along.
 */
export interface SidebarMove {
  closes: boolean
  byItself: boolean
  duration: number
  slide?: Animation | undefined
}

/** Moves the map's camera, always inside the zoom and pan limits of what is on the map. */
export interface Camera {
  limits(): Limits
  /** The size of the map, and how much of its top and bottom overlays cover. */
  size(): MapArea & { top: number }
  /** Where a view goes that the limits have moved past (`backInLimits`), or nothing when it stays. */
  inside(viewport: Viewport): Viewport | undefined
  /**
   * Returns where the camera goes, after the limits. `within` is a box that counts as content already, for a move that
   * follows a drop before the map has drawn the new layout: the pan limits then reach past it.
   */
  move(viewport: Viewport, duration?: number, within?: Rect): Viewport
  /** Zooms at once, keeping the point of the map where it is, inside the limits of that zoom. Returns where the camera goes. */
  zoomAt(zoom: number, point: { x: number; y: number }): Viewport
  /**
   * Leads to a view, or to the whole board, in the one movement of the wheel, the zoom buttons and the keys (`createRide`).
   * `how` says that a wheel or a swipe leads it (`RideFrom`).
   */
  ride(to: Viewport | 'fit', how?: RideFrom): void
  /** Where that movement leads, while there is one. */
  riding(): Viewport | undefined
  /** Ends that movement where the map is. */
  halt(): void
  /** Makes the moves that `run` asks for one straight glide of this long on this curve, in step with something else that moves. */
  glide(duration: number, ease: (time: number) => number, run: () => void): void
  /** Moves the view back inside new limits. Unlike `move`, it leaves a fitted view fitted, so the board is still framed again when the map changes. */
  pull(viewport: Viewport, duration?: number): Viewport
  /** Frames the whole content, or a box of it. */
  frame(options?: Frame, duration?: number): Viewport
  /** Where `frame` would take the camera with these options, without moving it. */
  preview(options?: Frame): Viewport
  /**
   * Where the glide in flight is going, from a step, a zoom, or any other move with a duration. Nothing when the camera
   * is at rest, once the glide has landed, or once the reader or another move has taken the camera over.
   */
  heading(): Viewport | undefined
  /**
   * Frames a box at once when any of it is off the free part of the map, and leaves a box that shows whole alone.
   * Returns whether the camera moved.
   */
  show(box: Rect, options?: { padding?: number; maxZoom?: number }): boolean
  /**
   * Keeps a fitted view fitted: while the view is still the last whole-board frame and nothing else has moved the camera
   * since, frames the whole board again when the map has a new size, or always while the board is still `opening`.
   * Returns `framed` when it framed the board again, `kept` when the view was fitted already, and nothing when the view
   * is not fitted.
   */
  refit(opening?: boolean): 'framed' | 'kept' | undefined
  /**
   * The view stays where it is although the room for it changes: `refit` leaves it until the next fit. `floor` is the width the
   * map has just got back, which the zoom limits keep as room until then, so the lowest zoom does not jump above the view.
   */
  stay(floor?: number): void
  /**
   * Whether the reader has not moved or zoomed the view since it was last fitted. Moves of the app that only uncover a thing
   * (`pull`), and a panel that keeps the map still (`stay`), do not count.
   */
  unmoved(): boolean
  /**
   * Stops a glide that leads to such a view, where the map is now, which counts as unmoved from then on. Says whether
   * there was one.
   */
  stopGlide(): boolean
  /**
   * For a move that the app makes past the camera, such as React Flow's pan to a card that takes the focus. Ask before
   * it, and call what this returns once it has happened: a view that was unmoved still is.
   */
  carry(): () => void
  /** Frames the whole board once the map has drawn its next layout, such as after Tidy layout. */
  fitAfterLayout(): void
  /**
   * Steps the zoom in or out, resets it to 100%, or fits the whole board. It glides when `animate` and motion is allowed.
   * `held` says that the key is still down, for a zoom at an even speed.
   */
  zoom(command: ZoomCommand, animate?: boolean, held?: boolean): void
  /** The map moves along with a drag (`StartEdgePan`). */
  edgePan: StartEdgePan
  /** Where a card is on the map now. */
  rectOf(id: string): Rect | undefined
  /**
   * The box around something selected on the map: a part, both ends of a connection or of a bundle, or a drawing. Nothing
   * for the board.
   */
  boxOf(selection: Selection): Rect | undefined
  /** Picks up the part in focus, or the selected one, to move with the keys: arrows move it, Enter or M drops it, Escape puts it back. */
  moveMode(): void
  /** Every card and every drawn line, as the map shows them now. */
  scene(): Scene
}

export type ZoomCommand = 'in' | 'out' | 'reset' | 'fit'

/** The camera of the map that is open, for code outside the map such as commands. Empty while no map is shown. */
export interface CameraSlot {
  get(): Camera | undefined
  set(camera: Camera | undefined): void
}

export function createCameraSlot(): CameraSlot {
  let current: Camera | undefined
  return { get: () => current, set: (camera) => (current = camera) }
}

export const CameraSlotContext = createContext<CameraSlot>(createCameraSlot())

export const CameraContext = createContext<Camera | undefined>(undefined)

export function useCamera(): Camera {
  const camera = useContext(CameraContext)
  if (!camera) throw new Error('useCamera needs a CameraContext')
  return camera
}

/** How long a glide of the camera takes. Reduced motion moves at once. */
export const GLIDE_MS = DUR.base

export function prefersStillness(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
