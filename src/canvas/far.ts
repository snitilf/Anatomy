import { textWidth } from './textMeasure'

/**
 * The three detail levels on the map:
 * - `full`: cards show their name and whole sentences; all lines and labels show.
 * - `title`: cards show their name alone and keep every line and label.
 * - `far`: groups show as named blocks and lines bundle per pair of groups.
 */
export type DetailLevel = 'full' | 'title' | 'far'

/** Below this zoom a 12px summary draws under 9px on screen, so cards switch to titles alone. */
export const TITLE_ENTER = 0.75
/** Hysteresis band above `TITLE_ENTER` so a small resize at the threshold does not flip the level. */
export const TITLE_EXIT = 0.79

/** Below this zoom a 240px card is too narrow for an 11px title in two lines, so the map switches to the far view. */
export const FAR_ENTER = 0.45
/** Hysteresis band above `FAR_ENTER` so a small resize at the threshold does not flip the level. */
export const FAR_EXIT = 0.49

/** A glide at one zoom can come out a rounding error under it on its way, which must not change the level at a threshold. */
const under = (zoom: number, level: number) => zoom < level - 1e-6

/** The detail level for a zoom on its own, used when a board opens (never from an earlier board's state). */
export function detailFor(zoom: number): DetailLevel {
  if (under(zoom, FAR_ENTER)) return 'far'
  if (under(zoom, TITLE_ENTER)) return 'title'
  return 'full'
}

/** The next detail level for a zoom, with hysteresis at both thresholds so small resizes do not flicker. */
export function nextDetail(was: DetailLevel, zoom: number): DetailLevel {
  if (was === 'far') {
    if (under(zoom, FAR_EXIT)) return 'far'
    return under(zoom, TITLE_ENTER) ? 'title' : 'full'
  }
  if (was === 'title') {
    if (under(zoom, FAR_ENTER)) return 'far'
    if (!under(zoom, TITLE_EXIT)) return 'full'
    return 'title'
  }
  return detailFor(zoom)
}

/** The level the map takes while the camera is on its way to the zoom `going`: only one that still holds there. */
export function detailOnTheWay(was: DetailLevel, zoom: number, going?: number): DetailLevel {
  const next = nextDetail(was, zoom)
  return going !== undefined && nextDetail(was, going) !== next ? was : next
}

/** Whether the map is in the far view at this zoom, given whether it was before. */
export function nextFar(was: boolean, zoom: number): boolean {
  return under(zoom, was ? FAR_EXIT : FAR_ENTER)
}

/** Quarter steps of growth in the far view, so group and bundle labels hold 12 to 14px on screen. */
const FAR_STEP = 4
/** Tenth steps in full and title views, so text keeps its least size on screen with small discrete jumps. */
const NEAR_STEP = 10

/** How much line and group labels are drawn larger on the board in the far view, so their text stays at its base size on screen. */
export function farLabelScale(zoom: number): number {
  return Math.ceil((1 / Math.max(zoom, 0.01)) * FAR_STEP - 1e-6) / FAR_STEP
}

/** How much line and group labels grow on the board so they never draw under their own 12px on screen. */
export function labelScale(zoom: number, far: boolean): number {
  if (far) return farLabelScale(zoom)
  const needed = 1 / Math.max(zoom, 0.01)
  if (needed <= 1) return 1
  return Math.ceil(needed * NEAR_STEP - 1e-6) / NEAR_STEP
}

/** The near-view label scale in tenths: the step `data-label-step` names and `stepsWithoutRoom` counts in. */
export function labelStep(zoom: number): number {
  return Math.round(labelScale(zoom, false) * 10)
}

/**
 * What the current view hides and how to see it, in two sentences, or undefined when all lines and labels are shown. The
 * far view draws the lines between parts as bundles and leaves out what the cards say. `hiddenLabels` counts the labels
 * held back for want of a place and those with no room at the current zoom.
 */
export function hiddenDetailText(detail: DetailLevel, quiet: boolean, hiddenLabels: number): string | undefined {
  if (detail === 'far') return 'Details hidden. Zoom in to see them.'
  if (quiet) return 'Labels hidden. Point at a line to read one.'
  if (hiddenLabels === 1) return '1 label hidden. Point at its line to read it.'
  if (hiddenLabels > 1) return `${hiddenLabels} labels hidden. Point at a line to read one.`
  return undefined
}

/** The zoom a group is framed at, at least, when it is picked in the far view: cards show their text there. */
export const GROUP_FRAME_ZOOM = 0.8

/** What a tile needs to carry its whole name: the name and 6px of room on each side, at natural size, before the scale. */
const NAME_PADDING = 12

/** What the far view says at one zoom: the part names on the tiles, or the count of parts under each group name. */
export type FarNaming = 'list' | 'count'

const decided = new WeakMap<readonly unknown[], Map<number, FarNaming>>()

/**
 * What the far view says at this zoom, for every tile and group at once. All tiles carry their whole name when each one
 * is wide enough for its own; otherwise none does and each group says how many parts it has. The label scale is
 * quantized, so a tile list is worked out once per step of it and not once per frame.
 */
export function farNaming(zoom: number, tiles: readonly { width: number; label: string }[]): FarNaming {
  const scale = farLabelScale(zoom)
  const steps = decided.get(tiles) ?? new Map<number, FarNaming>()
  decided.set(tiles, steps)
  let naming = steps.get(scale)
  if (!naming) {
    naming = tiles.every((t) => (textWidth(t.label, 'label') + NAME_PADDING) * scale <= t.width) ? 'list' : 'count'
    steps.set(scale, naming)
  }
  return naming
}
