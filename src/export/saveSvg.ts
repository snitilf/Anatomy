import { downloadText } from '../app/download'
import type { Board } from '../board/schema'
import type { Layer } from '../layer/model'
import { boardToSvg, type Palette } from './boardSvg'

/** The file name for a board's picture: its title as lowercase words joined by hyphens, or its ID when the title has none. */
export function svgFileName(board: Pick<Board, 'title' | 'id'>): string {
  const slug = board.title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${slug === '' ? board.id : slug}.svg`
}

const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0')

/**
 * A color as the browser computes it (`rgb()`, `rgba()`, or `color(srgb ...)`) in the form every SVG viewer reads: `#rrggbb`,
 * or `rgba()` when it is see-through. A value it cannot read is an error, so nothing but a color ever reaches the file.
 */
export function cssColor(computed: string): string {
  const m = /^(rgba?|color)\(\s*(?:srgb\s+)?([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+%?))?\s*\)$/.exec(computed.trim())
  if (!m) throw new Error(`a value that is not a computed color: ${JSON.stringify(computed)}`)
  const unit = m[1] === 'color' ? 255 : 1
  const [r, g, b] = [m[2], m[3], m[4]].map((v) => Math.min(255, Math.round(Number(v) * unit)))
  const alpha = m[5] === undefined ? 1 : m[5].endsWith('%') ? parseFloat(m[5]) / 100 : Number(m[5])
  return alpha >= 1 ? `#${hex(r as number)}${hex(g as number)}${hex(b as number)}` : `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 1000) / 1000})`
}

/** The colors that draw the map, as styles of the page: each token, or the mix the map's own style sheet makes from it. */
const SOURCES: Record<Exclude<keyof Palette, 'font' | 'washes' | 'edges'>, string> = {
  canvas: 'var(--bg)',
  card: 'var(--raised)',
  cardEdge: 'var(--card-edge)',
  text: 'var(--fg)',
  text2: 'var(--fg-2)',
  line: 'var(--line)',
  yoursInk: 'var(--yours-ink)',
  yoursText: 'var(--yours-text)',
  sticky: 'color-mix(in srgb, var(--yours) var(--sticky-mix), var(--raised))',
}

/** The colors of the theme in use, resolved through the page, so the file looks like the map in either theme. */
function currentPalette(): Palette {
  const probe = document.body.appendChild(document.createElement('span'))
  try {
    const color = (css: string) => {
      probe.style.color = css
      return cssColor(getComputedStyle(probe).color)
    }
    const colors = Object.fromEntries(Object.entries(SOURCES).map(([name, css]) => [name, color(css)])) as Omit<Palette, 'font' | 'washes' | 'edges'>
    // The same mixes the group area and its outline are painted with, once for each hue.
    const wash = (hue: number) => color(`color-mix(in srgb, var(--group-${hue}) var(--wash-${hue}), transparent)`)
    const edge = (hue: number) => color(`color-mix(in srgb, var(--group-mark-${hue}) var(--mark-edge-share), transparent)`)
    const washes = [wash(1), wash(2), wash(3), wash(4)] as const
    const edges = [edge(1), edge(2), edge(3), edge(4)] as const
    probe.style.fontFamily = 'var(--font-sans)'
    return { ...colors, washes, edges, font: getComputedStyle(probe).fontFamily }
  } finally {
    probe.remove()
  }
}

/** Saves the map as an SVG file through the browser's download. Throws when the browser cannot make the file. */
export function saveBoardSvg(board: Board, layer: Layer): void {
  downloadText(svgFileName(board), boardToSvg(board, layer, currentPalette()), 'image/svg+xml')
}
