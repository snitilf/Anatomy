import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { Point } from '../layout/geometry'

/** A press that moves less than this, in screen pixels, is a click. */
const CLICK_SLOP = 5

/** What the map does with a drag of a group. Distances are in board units, places of the pointer in screen pixels. */
export interface GroupDrag {
  /** A group may be dragged: the Select tool, and no walkthrough playing. */
  enabled: boolean
  far: () => boolean
  /** The point of the board under a place on the screen. */
  toBoard: (at: Point) => Point
  /**
   * Picks the group up, pressed at `press` with the pointer at `at`. False when it cannot be. `follow` puts it under the
   * pointer again after the map has moved along.
   */
  begin: (group: string, press: Point, at: Point, follow: () => void) => boolean
  /** Still in hand: not put back by Escape, and not gone. */
  live: () => boolean
  move: (dx: number, dy: number) => void
  /** Lets go, or gives up when the pointer is cancelled. */
  end: (dx: number, dy: number, dropped: boolean) => void
}

/** The group whose handle is under the pointer: its name, or in the far view its block or its name button. */
function handleOf(target: EventTarget | null, far: boolean): string | undefined {
  if (!(target instanceof Element)) return undefined
  const name = target.closest<HTMLElement>('[data-group-name]')?.dataset.groupName
  if (name) return name
  if (!far) return undefined
  const label = target.closest<HTMLElement>('button[data-far-label]')?.dataset.farLabel
  return label || target.closest<HTMLElement>('.react-flow__node-group-area')?.dataset.id?.slice('group:'.length)
}

/**
 * Drags a group by its handle with our own pointer handling, not the map library's node drag: a press that moves under
 * `CLICK_SLOP` stays a click, and moves are coalesced to one for each frame. The pointer is captured, the view moves only
 * along the edges of the map (`Camera.edgePan`), and the click that ends a drag is not a click on what lies under it.
 */
export function useGroupDrag(box: RefObject<HTMLElement | null>, drag: GroupDrag) {
  const latest = useRef(drag)
  useLayoutEffect(() => {
    latest.current = drag
  })
  useEffect(() => {
    const root = box.current
    if (!root) return
    const onDown = (event: PointerEvent) => {
      const now = latest.current
      if (!now.enabled || event.button !== 0 || !event.isPrimary) return
      const group = handleOf(event.target, now.far())
      if (!group) return
      const { pointerId, clientX, clientY } = event
      const target = event.target as Element
      let at = { x: clientX, y: clientY }
      let started = false
      let frame = 0
      /** The point of the board that was taken. The pointer keeps it, also while the map moves. */
      let from = { x: 0, y: 0 }
      const delta = () => {
        const now = latest.current.toBoard(at)
        return { dx: Math.round(now.x - from.x), dy: Math.round(now.y - from.y) }
      }
      const put = () => {
        if (latest.current.live()) latest.current.move(delta().dx, delta().dy)
      }
      const flush = () => {
        frame = 0
        put()
      }
      const finish = (event: PointerEvent, dropped: boolean) => {
        if (event.pointerId !== pointerId) return
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.cancelAnimationFrame(frame)
        if (!started) return
        delete root.dataset.carrying
        if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId)
        // The click that comes after a drag is not a click on what lies under the pointer.
        const swallow = (click: MouseEvent) => {
          click.stopPropagation()
          click.preventDefault()
        }
        window.addEventListener('click', swallow, { capture: true, once: true })
        window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0)
        at = { x: event.clientX, y: event.clientY }
        latest.current.end(delta().dx, delta().dy, dropped)
      }
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== pointerId) return
        at = { x: move.clientX, y: move.clientY }
        if (!started) {
          if (Math.hypot(at.x - clientX, at.y - clientY) < CLICK_SLOP) return
          const press = { x: clientX, y: clientY }
          from = latest.current.toBoard(press)
          if (!latest.current.begin(group, press, at, put)) return finish(move, false)
          started = true
          root.dataset.carrying = ''
          target.setPointerCapture?.(pointerId)
        }
        if (frame === 0) frame = window.requestAnimationFrame(flush)
      }
      const onUp = (up: PointerEvent) => finish(up, true)
      const onCancel = (cancel: PointerEvent) => finish(cancel, false)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
    }
    root.addEventListener('pointerdown', onDown)
    return () => root.removeEventListener('pointerdown', onDown)
  }, [box])
}
