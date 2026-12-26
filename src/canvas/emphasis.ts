/**
 * Spotlights parts and lines on the map while the pointer or focus is on their row in the sidebar.
 * One style rule in the page, so the map does not render again.
 */
let sheet: HTMLStyleElement | undefined
/** What the last spot that the pointer settled on made step back, and the timer until the next one does. */
let rest = ''
let timer = 0

/**
 * How long the pointer stays on one thing, in ms, before the rest of the map steps back for it. What is lit changes at once,
 * so a pointer that crosses many cards or rows lights each of them and leaves the rest of the map alone.
 */
export const SETTLE = 100

/**
 * Lets the light ease, in or out (`data-light`, Canvas.module.css). With nothing, the map changes at once again, as it
 * does from the next press, key or turn of the wheel, so that a choice, a drag or a zoom is not eased. It is not taken
 * off on a clock: that restyles the whole map once more for each change, and a large map drops a frame for it.
 */
export function easeLight(to?: 'in' | 'out'): void {
  // The timers below may outlive the page.
  if (typeof document === 'undefined') return
  const map = document.querySelector<HTMLElement>('[data-hover-scope]')
  if (!map) return
  if (!to) {
    delete map.dataset['light']
    return
  }
  map.dataset['light'] = to
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, still, { capture: true, once: true, passive: true })
}

function still(): void {
  easeLight()
}

/** The rules that let every line and label outside `keep` (an attribute selector) step back. */
export function stepBackRules(keep: string): string {
  // Lines fade by opacity. A label keeps its cutout, so only its words step back, by color, the same way as a faded label.
  // A line already stepped back by a selection stays where the spotlight put it.
  return `[data-hover-scope] g[data-ends]:not(${keep}):not([data-faded]) { opacity: var(--fade-line); }
[data-hover-scope] [data-label][data-ends]:not(${keep}):not([data-pointed]):not([data-selected]) { color: color-mix(in srgb, var(--fg-2) var(--faded-label), transparent); }`
}

/** What a row in the sidebar points at on the map: parts by id, and lines by their edge id. */
export interface Spot {
  parts?: readonly string[]
  edges?: readonly string[]
  /** Group areas, by the id of their node (`group:<id>`), which take the lift of a hovered area in the far view. */
  groups?: readonly string[]
}

/** One selector for every edge of a row, with `scope` before each and `after` behind each. */
const each = (ids: readonly string[], scope: string, tag: string, after = '') =>
  ids.map((id) => `${scope} ${tag}[data-edge="${CSS.escape(id)}"]${after}`).join(',\n')

/** The look of selection, lighter: an accent edge and a thin ring, where selection has a thicker one. A selected card keeps its own. */
export function partRules(parts: readonly string[]): string {
  const nodes = parts.map((id) => `[data-hover-scope] .react-flow__node[data-id="${CSS.escape(id)}"] [data-card]:not([data-selected])`)
  // A tile in the far view has no edge to speak of, so it takes a tint of the accent.
  const tiles = parts.map((id) => `[data-hover-scope][data-far] .react-flow__node[data-id="${CSS.escape(id)}"] [data-card]:not([data-selected])`)
  return `${tiles.join(',\n')} { background: color-mix(in srgb, var(--accent) 30%, var(--bg)); }
${nodes.join(',\n')} { border-color: color-mix(in srgb, var(--accent) 85%, transparent); border-style: solid; opacity: 1; }`
}

/** An area in the far view, lifted the way the pointer on it lifts it. Its edge keeps its hue. */
function groupRules(groups: readonly string[]): string {
  const areas = groups.map((id) => `[data-hover-scope][data-far] .react-flow__node[data-id="${CSS.escape(id)}"] > div`)
  return `${areas.join(',\n')} { background: var(--area-lift); }`
}

function edgeRules(ids: readonly string[]): string {
  const far = '[data-hover-scope][data-far]'
  const quiet = '[data-hover-scope][data-labels="quiet"]'
  return `${each(ids, '[data-hover-scope]', 'g')} { opacity: 1; }
${each(ids, '[data-hover-scope]', 'g', ' .react-flow__edge-path')} { stroke: var(--lit, var(--fg)) !important; }
${each(ids, far, 'g')} { opacity: 1 !important; }
${each(ids, far, 'g', ' .react-flow__edge-path')} { stroke-dasharray: none !important; stroke-width: calc(2px * var(--label-scale, 1)) !important; }
${each(ids, '[data-hover-scope]', '[data-label]')} { color: var(--fg); }
${each(ids, quiet, '[data-label]')} { visibility: visible !important; opacity: 1 !important; filter: none !important; }`
}

/**
 * Outlines parts and lines on the map while the pointer or focus is on their row in the sidebar.
 * A transient spotlight, lighter than selection's. It is one style rule in the page, so the map does not render again.
 * It never moves the camera: a target out of view shows nothing.
 * What a pointer lights eases, and goes as the light of the map does: all of it together, once the pointer has settled
 * off the row. What a key or another page changes is there at once.
 */
export function spotlight(spot: Spot | undefined, pointer = false) {
  if (typeof document === 'undefined') return
  window.clearTimeout(timer)
  if (pointer && !spot) {
    timer = window.setTimeout(() => {
      rest = ''
      if (sheet) sheet.textContent = ''
      easeLight('out')
    }, SETTLE)
    return
  }
  if (!sheet) {
    sheet = document.createElement('style')
    document.head.append(sheet)
  }
  const parts = spot?.parts ?? []
  const edges = spot?.edges ?? []
  const groups = spot?.groups ?? []
  const lit = [parts.length > 0 ? partRules(parts) : '', groups.length > 0 ? groupRules(groups) : '', edges.length > 0 ? edgeRules(edges) : '']
    .filter(Boolean)
    .join('\n')
  const ease = pointer ? 'in' : undefined
  easeLight(ease)
  sheet.textContent = `${rest}\n${lit}`
  timer = window.setTimeout(() => {
    rest = edges.length > 0 ? stepBackRules(edges.map((id) => `[data-edge="${CSS.escape(id)}"]`).join()) : ''
    easeLight(ease)
    if (sheet) sheet.textContent = `${rest}\n${lit}`
  }, SETTLE)
}
