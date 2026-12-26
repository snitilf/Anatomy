import { useReactFlowStoreApi, useViewportStore, ViewportPortal } from '@xyflow/react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type FocusEvent, type MouseEvent, type PointerEvent } from 'react'
import { ringsShow } from '../app/inputMode'
import { union, type Point, type Rect } from '../layout/geometry'
import { type BundleWords } from './bundleWords'
import { middleOf, nearestBundle, visibleArrows, type Bundle } from './bundleRoutes'
import { SETTLE, spotlight } from './emphasis'
import { farLabelScale, farNaming } from './far'
import { farNames, placeLabels, tagRect, type FarName } from './farLabels'
import { declutterTags } from './tagDeclutter'
import { clampTip, TIP_SETTLE } from './useTipClamp'
import styles from './FarLayer.module.css'

export interface FarGroup {
  id: string
  label: string
  count: number
  area: Rect
}

/** A tile whose name tag stays up: the selected part, or one of a walkthrough step. */
export interface FarLit {
  rect: Rect
  label: string
  /** Lit by a walkthrough step and not selected. Such a tile shows no tag while every tile carries its own name. */
  step: boolean
}

/** How far a press may travel and still count as a click, in screen pixels. Past it, the map was being dragged. */
const CLICK_SLOP = 4

/** How far from a line a tap still picks it, in screen pixels: half the width of its touch target. */
const TOUCH_REACH = 12

/** How a group says its size: "1 part", "15 parts". */
const partsOf = (count: number) => `${count} ${count === 1 ? 'part' : 'parts'}`

const unitOf = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>('[data-unit]') : null)

/**
 * What the map draws in the far view, in board coordinates: the name and part count of each group, and the bundled lines between groups with their counts and arrowheads. All of
 * it is counter-scaled by `--label-scale`, so it holds a size on screen. Where each count sits is worked out for the
 * label scale, so it never lands on a name or a tile, and a count with no room is left out.
 *
 * Each bundle is one unit: its line with a wide invisible stroke for the pointer, its arrowhead, and one button, which is
 * the count where there is room for it and a hidden one where there is not. The pointer and the keyboard lift a bundle
 * and its two ends and name it in one shared tag. That is done on the elements, not in state, so the pointer moving over
 * the lines never renders the layer.
 */
export const FarLayer = memo(function FarLayer({
  groups,
  bundles,
  tiles,
  lit,
  selected,
  selectedEnds,
  words,
  onPick,
  onOpen,
}: {
  groups: readonly FarGroup[]
  bundles: readonly Bundle[]
  /** Every card, which a count keeps off. */
  tiles: readonly (Rect & { label: string })[]
  /** The tiles whose name tag stays up. The names of the groups keep clear of the tags that show. */
  lit: readonly FarLit[]
  /** The key of the selected bundle. */
  selected?: string | undefined
  /** The two ends of the selected bundle. The names of the other groups step back. */
  selectedEnds?: readonly string[] | undefined
  /** How a bundle reads, for its tag and its button. */
  words: (bundle: Bundle) => BundleWords
  onPick: (id: string) => void
  /** Selects a bundle, or the connection it holds when it holds one. */
  onOpen: (bundle: Bundle) => void
}) {
  const scale = useViewportStore((s) => farLabelScale(s.transform[2]))
  // One rule per zoom: every tile carries its name, or none does and each group counts its parts. It changes on a step crossing.
  const naming = useViewportStore((s) => farNaming(s.transform[2], tiles))
  const { optionsStore, viewportStore } = useReactFlowStoreApi()
  // The tiles take it from the map's attribute, so the tiles themselves never render on a crossing.
  useLayoutEffect(() => {
    const map = optionsStore.getState().domNode
    map?.setAttribute('data-naming', naming)
    return () => map?.removeAttribute('data-naming')
  }, [optionsStore, naming])
  // The frame Fit shows: every group and every tile. A name never runs past its right edge, and keeps clear of the parts,
  // the lines, and the name tags that stay up.
  const names = useMemo(() => {
    const boxes = [...groups.map((g) => g.area), ...tiles]
    const frame = union(boxes) ?? { x: 0, y: 0, width: 0, height: 0 }
    const tags = lit.flatMap((t) => (naming === 'list' && t.step ? [] : [tagRect(t.rect, t.label, scale)]))
    return farNames(
      groups.map((g) => ({ ...g, note: naming === 'count' ? partsOf(g.count) : '' })),
      [...tiles, ...tags],
      frame,
      scale,
      bundles,
    )
  }, [groups, tiles, lit, naming, bundles, scale])
  // The names on the map, which the counts keep clear of. A name left off the map takes no room.
  const shownNames = useMemo(() => [...names.values()].filter((n) => !n.hidden).map((n) => n.rect), [names])
  const said = useMemo(() => new Map(bundles.map((b) => [b.id, words(b)])), [bundles, words])
  const placed = useMemo(
    () => placeLabels(bundles, new Map([...said].map(([id, w]) => [id, w.label])), [...tiles, ...shownNames], scale),
    [bundles, said, tiles, scale, shownNames],
  )
  // Heads that would pile into a ladder at a block's edge are dropped. This follows the quantized scale, so it runs on a
  // threshold crossing and never per frame.
  const heads = useMemo(() => visibleArrows(bundles, scale), [bundles, scale])
  const byId = useMemo(() => new Map(bundles.map((b) => [b.id, b])), [bundles])

  // The name tags that stay up leave one another room, and the group names and the map's edge. Each tag finds its own place
  // after it has drawn (`useTipClamp`), so this runs one frame after each of those measures, and again when the camera comes
  // to rest. While a rest run is waiting, the others stand aside: the camera is still moving and the tags with it.
  useEffect(() => {
    const map = optionsStore.getState().domNode
    if (!map) return
    let resting: number | undefined
    const settle = TIP_SETTLE.map((ms) =>
      window.setTimeout(() => {
        if (resting === undefined) declutterTags(map)
      }, ms + 20),
    )
    let last = viewportStore.getState().transform
    const off = viewportStore.subscribe((state) => {
      if (state.transform === last) return
      last = state.transform
      window.clearTimeout(resting)
      resting = window.setTimeout(() => {
        resting = undefined
        declutterTags(map)
      }, 140)
    })
    return () => {
      settle.forEach(window.clearTimeout)
      window.clearTimeout(resting)
      off()
    }
  }, [optionsStore, viewportStore, lit, naming, names])

  const layer = useRef<HTMLDivElement>(null)
  const anchor = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const shown = useRef<string | undefined>(undefined)
  const pressed = useRef<{ x: number; y: number } | undefined>(undefined)
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined)

  /** The bundle that the pointer has just reached, whose tag comes when the pointer settles. */
  const coming = useRef<{ id?: string; timer?: number }>({})
  /** Names a bundle in the shared tag at a point of the board, inside the map, and lifts its two ends. */
  const show = useCallback(
    (id: string, at: Point) => {
      const bundle = byId.get(id)
      const el = tip.current
      const spot = anchor.current
      if (!bundle || !el || !spot) return
      coming.current = {}
      shown.current = id
      el.textContent = said.get(id)?.tag ?? ''
      spot.style.left = `${at.x}px`
      spot.style.top = `${at.y}px`
      el.dataset.show = ''
      const map = layer.current?.closest('.react-flow')?.getBoundingClientRect()
      if (map) clampTip(el, map, viewportStore.getState().transform[2])
      const ends = [bundle.a, bundle.b]
      spotlight({ groups: ends.filter((e) => e.startsWith('group:')), parts: ends.filter((e) => !e.startsWith('group:')) }, true)
    },
    [byId, said, viewportStore],
  )
  const hide = useCallback(() => {
    window.clearTimeout(coming.current.timer)
    coming.current = {}
    if (shown.current === undefined) return
    shown.current = undefined
    if (tip.current) delete tip.current.dataset.show
    spotlight(undefined, true)
  }, [])

  // A bundle that goes while its tag is up (a link added, a layout that changed) takes the tag and the lift with it.
  useEffect(() => {
    if (shown.current !== undefined && !byId.has(shown.current)) hide()
  }, [byId, hide])

  // The layer goes with the far view. A tag and a lift it left behind go too.
  useEffect(
    () => () => {
      window.clearTimeout(coming.current.timer)
      if (shown.current !== undefined) spotlight(undefined)
    },
    [],
  )

  // Only a pointer that really moved names a bundle. A zoom or a pan slides lines under a still one, and a drag passes over
  // many: neither may flicker through them.
  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' || event.buttons !== 0) return
    const last = pointer.current
    if (last && last.x === event.clientX && last.y === event.clientY) return
    pointer.current = { x: event.clientX, y: event.clientY }
    const id = unitOf(event.target)?.dataset.unit
    if (!id) return hide()
    if (id === shown.current || id === coming.current.id) return
    // The tag is at the pointer, in board pixels: the layer sits at the board's origin.
    const origin = layer.current?.getBoundingClientRect()
    const zoom = viewportStore.getState().transform[2]
    if (!origin || zoom <= 0) return
    hide()
    const at = { x: (event.clientX - origin.left) / zoom, y: (event.clientY - origin.top) / zoom }
    // The tag comes once the pointer has settled, so one that passes over many lines leaves no words behind.
    coming.current = { id, timer: window.setTimeout(() => show(id, at), SETTLE) }
  }
  const onLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') hide()
  }
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const id = unitOf(event.target)?.dataset.unit
    // A press focuses the button too, and the pointer has shown the tag already.
    if (!id || !ringsShow()) return
    const bundle = byId.get(id)
    if (bundle) show(id, placed.get(id) ?? middleOf(bundle.points))
  }
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (unitOf(event.target)) hide()
  }
  const onPress = (event: PointerEvent<HTMLDivElement>) => {
    pressed.current = { x: event.clientX, y: event.clientY }
  }
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    let id = unitOf(event.target)?.dataset.unit
    if (!id) return
    // A finger covers several lines at once and the browser gives the touch to the one drawn last. Give it to the line nearest the finger.
    // A count is a button of its own, and a tap on it stays with its bundle.
    if ((event.nativeEvent as globalThis.PointerEvent).pointerType === 'touch' && !(event.target instanceof Element && event.target.closest('button'))) {
      const origin = layer.current?.getBoundingClientRect()
      const zoom = viewportStore.getState().transform[2]
      if (origin && zoom > 0)
        id = nearestBundle(bundles, { x: (event.clientX - origin.left) / zoom, y: (event.clientY - origin.top) / zoom }, TOUCH_REACH / zoom) ?? id
    }
    // A click on a bundle is not a click on the map behind it, which would clear the selection.
    event.stopPropagation()
    const start = pressed.current
    pressed.current = undefined
    // A drag that began on a line pans the map. It does not pick the bundle where it ends.
    if (start && event.detail !== 0 && Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP) return
    const bundle = byId.get(id)
    if (bundle) onOpen(bundle)
  }

  return (
    <ViewportPortal>
      <div
        ref={layer}
        className={styles.layer}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerDown={onPress}
        onFocus={onFocus}
        onBlur={onBlur}
        onClick={onClick}
      >
        {groups.map((g) => {
          const name = names.get(g.id) as FarName
          return (
            <div key={g.id} className={styles.anchor} style={{ left: name.rect.x, top: name.rect.y }}>
              <button
                type="button"
                className={styles.name}
                style={{ maxWidth: name.room, '--edge': `${name.edge}px` } as CSSProperties}
                data-inside={name.inside || undefined}
                data-hidden={name.hidden || undefined}
                data-far-label={g.id}
                data-quiet={selectedEnds && !selectedEnds.includes(`group:${g.id}`) ? '' : undefined}
                data-full={g.label}
                aria-label={`${g.label}, ${partsOf(g.count)}. Zoom to this group.`}
                onClick={() => onPick(g.id)}
              >
                <span className={styles.text} data-cut="">
                  {g.label}
                </span>
                {/* A space keeps the visible words in the accessible name; the flex row draws no gap for it. */}
                {naming === 'count' && ' '}
                {naming === 'count' && <span className={styles.number}>{partsOf(g.count)}</span>}
              </button>
            </div>
          )
        })}
        {bundles.map((b) => {
          const at = placed.get(b.id)
          const on = selected === b.id || undefined
          const say = said.get(b.id)
          const hint = b.count === 1 ? 'Open it.' : 'Show them.'
          // A label that shows words starts with them, so the name the button says holds what the eye reads.
          const label = `${at && say?.label ? `${say.label}: ` : ''}${say?.spoken ?? ''}. ${hint}`
          const head = b.arrow
          return (
            <div key={b.id} className={styles.unit} data-unit={b.id} data-on={on}>
              <svg className={styles.lines} width="1" height="1" aria-hidden="true">
                <path
                  d={b.d}
                  className={styles.bundle}
                  data-bundle=""
                  data-on={on}
                  data-planned={say?.planned || undefined}
                  style={{ '--w': b.width } as CSSProperties}
                />
                <path d={b.d} className={styles.hit} data-hit="" />
              </svg>
              {head && (
                <div
                  className={styles.arrow}
                  data-bundle=""
                  data-on={on}
                  data-dropped={heads.has(b.id) ? undefined : ''}
                  aria-hidden="true"
                  style={{ left: head.at.x, top: head.at.y, '--angle': `${head.angle}deg` } as CSSProperties}
                >
                  <svg width="10" height="10" viewBox="0 0 10 10">
                    <path d="M0 0 L-7 -3.5 L-7 3.5 Z" />
                  </svg>
                </div>
              )}
              {at ? (
                <button type="button" className={styles.count} data-bundle="" data-on={on} aria-label={label} style={{ left: at.x, top: at.y }}>
                  {say?.label}
                </button>
              ) : (
                <button type="button" className={styles.reach} aria-label={label} style={{ left: middleOf(b.points).x, top: middleOf(b.points).y }} />
              )}
            </div>
          )
        })}
        <div ref={anchor} className={styles.tipAnchor}>
          <div ref={tip} className={styles.tip} data-bundle-tip="" aria-hidden="true" />
        </div>
      </div>
    </ViewportPortal>
  )
})
