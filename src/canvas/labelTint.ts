import { FAR_ENTER, farLabelScale, labelScale } from './far'
import { pillHeight } from './labelPlacement'

interface Box {
  x: number
  y: number
  width: number
  height: number
  /** The hue of the area, 1 to 4. An area with none takes {@link NO_HUE}. */
  hue?: number
}

/** The hue of an area whose box has none: the quiet grey of the last step, which is also what `--group-ink` is without a `data-hue`. */
const NO_HUE = 4

/** A held-back label takes its own width on hover, up to this much. The same as `max-width` of `.pill[data-hidden]` in RelationshipEdge.module.css. */
const HELD_BACK_WIDTH = 260
/**
 * Away from the far view a label is drawn at most this much larger than its size on the map: its words keep their size
 * on screen. The largest is just above the far view, in the title level or in the far view's first step.
 */
const SCALE_MAX = Math.max(labelScale(FAR_ENTER, false), farLabelScale(FAR_ENTER))
/** The label grows a little when selected: a margin so a group at its edge is still counted. */
const MARGIN = 8

/**
 * The group areas under a label, as text, each one placed from the middle of the label: `dx,dy,width,height,hue` in map units, areas joined with `;`.
 * `anyZoom` takes every area: the selected label in the far view, which is drawn as large as the zoom makes it.
 * A text keeps the edge data equal from one build to the next when nothing moved.
 * The label paints these areas again under its words, so the cutout matches the map under it on every side of a group edge.
 */
export function labelTint(groups: readonly Box[], x: number, y: number, width: number, lines: number, heldBack: boolean, anyZoom = false): string {
  // The label is drawn larger as the map zooms out, so its reach on the map grows with it. In the far view only the selected label shows, at any size.
  const halfW = ((heldBack ? HELD_BACK_WIDTH : width) / 2) * SCALE_MAX + MARGIN
  const halfH = (pillHeight(heldBack ? 2 : lines) / 2) * SCALE_MAX + MARGIN
  return areaTint(groups, x, y, anyZoom ? undefined : { x: x - halfW, y: y - halfH, width: halfW * 2, height: halfH * 2 })
}

/**
 * The group areas that meet `reach`, as text, each one placed from the point `x`, `y`: the same form as `labelTint`.
 * Every area when `reach` is undefined. A group name takes its cutout this way, from the start of its words.
 */
export function areaTint(groups: readonly Box[], x: number, y: number, reach: Box | undefined): string {
  const under: string[] = []
  for (const g of groups) {
    if (reach && (g.x >= reach.x + reach.width || g.x + g.width <= reach.x || g.y >= reach.y + reach.height || g.y + g.height <= reach.y)) continue
    under.push([g.x - x, g.y - y, g.width, g.height, g.hue ?? NO_HUE].map((n) => Math.round(n * 10) / 10).join(','))
  }
  return under.join(';')
}

export interface TintBox {
  left: number
  top: number
  width: number
  height: number
  hue: number
}

/** The areas of {@link labelTint}, read back. */
export function readTint(tint: string): TintBox[] {
  if (tint === '') return []
  return tint.split(';').map((part) => {
    const [left = 0, top = 0, width = 0, height = 0, hue = NO_HUE] = part.split(',').map(Number)
    return { left, top, width, height, hue }
  })
}
