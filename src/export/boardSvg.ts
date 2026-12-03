import type { Board } from '../board/schema'
import { MANUAL_PREFIX, editedId } from '../canvas/mapGeometry'
import { KIND_STYLE, MANUAL_STYLE } from '../canvas/kinds'
import { contentBounds } from '../canvas/camera'
import { measuringByTable, textWidth } from '../canvas/textMeasure'
import { solveMap } from '../feedback/build'
import { CARD_TEXT, summaryLinesFor, wrapLines } from '../layout/cards'
import type { Point, Rect } from '../layout/geometry'
import { MARK_WORDS } from '../layer/markWords'
import type { Layer, Mark } from '../layer/model'
import { GROUP_HUES } from '../board/hue'
import { arrowEnds } from '../whiteboard/geometry'
import { cachedStrokePath } from '../whiteboard/stroke'

/** The resolved colors of one theme, as plain color values. The file has no style sheet to look them up in. */
export interface Palette {
  font: string
  canvas: string
  card: string
  cardEdge: string
  /** The wash of a group area for each hue, in the order of `hueOf`: index 0 is hue 1. */
  washes: readonly [string, string, string, string]
  /** The outline of a group area for each hue, in the same order. */
  edges: readonly [string, string, string, string]
  text: string
  text2: string
  line: string
  yoursInk: string
  yoursText: string
  sticky: string
}

const MARGIN = 32
const ARROW = { length: 9, half: 4 }

const num = (v: number) => String(Math.round(v * 100) / 100 + 0)
// Control characters and lone surrogates are not allowed in XML. Whitespace runs become one space.
const INVALID = /[^\P{Cc}\t\n\r]|\p{Cs}|[\uFFFE\uFFFF]/gu
const plain = (s: string) => s.replace(INVALID, '').replace(/\s+/g, ' ').trim()
const esc = (s: string) => plain(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

type Attrs = Record<string, string | number | undefined>
const attrs = (a: Attrs) =>
  Object.entries(a)
    .filter((e): e is [string, string | number] => e[1] !== undefined)
    .map(([k, v]) => ` ${k}="${typeof v === 'number' ? num(v) : esc(v)}"`)
    .join('')
const el = (name: string, a: Attrs, inner?: string) => (inner === undefined ? `<${name}${attrs(a)}/>` : `<${name}${attrs(a)}>${inner}</${name}>`)

/** What the map's own layout takes for an average character, at the size of each text: the card's title and summary figures, scaled. */
const CHAR = (size: number, bold: boolean) => (bold ? CARD_TEXT.titleChar / 13 : CARD_TEXT.summaryChar / 12) * size
/** Wide glyphs, such as Chinese, Japanese, and emoji, take the room of two and a half average characters. */
const weight = (char: string) => ((char.codePointAt(0) ?? 0) >= 0x2e80 ? 2.5 : 1)

/** Breaks text into lines the way the map does (`wrapLines`), and ends the last line with an ellipsis when words are left over. */
function wrap(text: string, width: number, charWidth: number, maxLines: number): string[] {
  const lines = text.split('\n').flatMap((paragraph) => wrapLines(paragraph, width, charWidth, weight))
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  const last = Array.from(kept[maxLines - 1] ?? '')
  let used = last.reduce((sum, c) => sum + weight(c), 0)
  while (last.length > 0 && used + 1 > Math.max(1, Math.floor(width / charWidth))) used -= weight(last.pop() ?? '')
  kept[maxLines - 1] = `${last.join('').trimEnd()}…`
  return kept
}

/** The rows of a line label: the map breaks it at spaces only, so each row is measured by the font table, as the pill was. Labels hold at most 60 characters. */
function labelRows(text: string, width: number, maxLines: number): string[] {
  const rows: string[] = []
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = rows[rows.length - 1]
    if (last !== undefined && textWidth(`${last} ${word}`, 'label') <= width) rows[rows.length - 1] = `${last} ${word}`
    else rows.push(word)
  }
  if (rows.length <= maxLines) return rows
  const kept = rows.slice(0, maxLines)
  kept[maxLines - 1] = `${kept[maxLines - 1] ?? ''}…`
  return kept
}

interface Words {
  x: number
  top: number
  lineHeight: number
  size: number
  fill: string
  weight?: number
  anchor?: 'middle'
}

/** One text element per line, so no renderer has to wrap. `top` is the top of the first line. */
function words(lines: readonly string[], w: Words): string {
  return lines
    .map((line, i) =>
      el(
        'text',
        {
          x: w.x,
          y: w.top + w.lineHeight * i + w.lineHeight / 2 + w.size * 0.35,
          'font-size': w.size,
          'font-weight': w.weight,
          fill: w.fill,
          'text-anchor': w.anchor,
        },
        esc(line),
      ),
    )
    .join('')
}

/** A filled arrowhead whose tip is the last point of the line, turned to the way the line arrives. */
function head(points: readonly Point[], fill: string): string {
  const tip = points[points.length - 1]
  if (!tip) return ''
  const back = [...points].reverse().find((p) => Math.hypot(p.x - tip.x, p.y - tip.y) >= ARROW.length / 2)
  if (!back) return ''
  const d = Math.hypot(tip.x - back.x, tip.y - back.y)
  const ux = (tip.x - back.x) / d
  const uy = (tip.y - back.y) / d
  const bx = tip.x - ux * ARROW.length
  const by = tip.y - uy * ARROW.length
  const corners = [tip, { x: bx - uy * ARROW.half, y: by + ux * ARROW.half }, { x: bx + uy * ARROW.half, y: by - ux * ARROW.half }]
  return el('path', { d: `M${corners.map((p) => `${num(p.x)},${num(p.y)}`).join('L')}Z`, fill })
}

/** The open head of a mark's arrow: two short strokes back from the tip. */
function chevron(a: Point, b: Point): string {
  const angle = Math.atan2(b.y - a.y, b.x - a.x)
  const arm = (turn: number) => `${num(b.x - Math.cos(angle + turn) * 10)},${num(b.y - Math.sin(angle + turn) * 10)}`
  return `M${arm(0.5)}L${num(b.x)},${num(b.y)}L${arm(-0.5)}`
}

/**
 * The map as a standalone SVG picture: every part with its words, every group, every line with its label, and everything the
 * user added. Positions and lines come from the same layout and routing the map uses. The file has no style sheet, link,
 * script, or picture, and nothing from the board is read as anything but text. The same inputs give the same file.
 */
export function boardToSvg(board: Board, layer: Layer, palette: Palette): string {
  return measuringByTable(() => draw(board, layer, palette))
}

/** The outline of the area of this hue. */
const edgeOf = (p: Palette, hue: number) => p.edges[hue - 1] ?? p.edges[GROUP_HUES - 1]

/** The wash of the area of this hue. */
const washOf = (p: Palette, hue: number) => p.washes[hue - 1] ?? p.washes[GROUP_HUES - 1]

function draw(board: Board, layer: Layer, p: Palette): string {
  const { scene, geometry } = solveMap(board, layer)
  const { rects } = scene
  const parts: string[] = []
  /** The extent of the lines and their labels, which `contentBounds` adds to the cards, groups, and marks. */
  const routes: Rect[] = []

  const groups = geometry.groups.map((g) =>
    el(
      'g',
      { class: 'group', 'aria-label': g.label },
      el('rect', { x: g.x, y: g.y, width: g.width, height: g.height, rx: 16, fill: washOf(p, g.hue), stroke: edgeOf(p, g.hue) }) +
        words(wrap(g.label, g.width - 32, CHAR(12, true), 1), { x: g.x + 16, top: g.y + 12, lineHeight: 16, size: 12, weight: 500, fill: p.text }),
    ),
  )

  const lines: string[] = []
  const labels: string[] = []
  const names = new Map([...board.components.map((c) => [c.id, c.label] as const), ...layer.proposals.map((q) => [q.id, q.label] as const)])
  const drawLine = (
    shape: NonNullable<ReturnType<typeof geometry.edges.get>>,
    how: { dash: string; width: number },
    ink: string,
    text: string,
    ends: string,
  ) => {
    const round = how.dash.startsWith('1.5') || how.dash === MANUAL_STYLE.dash
    lines.push(
      el(
        'g',
        { class: 'line', 'data-ink': ink === p.yoursInk ? 'yours' : undefined },
        el('title', {}, esc(text === '' ? ends : `${ends}: ${text}`)) +
          el('path', {
            d: shape.path,
            fill: 'none',
            stroke: ink,
            'stroke-width': how.width,
            'stroke-dasharray': how.dash || undefined,
            'stroke-linecap': round ? 'round' : 'butt',
          }) +
          head(shape.points, ink),
      ),
    )
    const xs = shape.points.map((q) => q.x)
    const ys = shape.points.map((q) => q.y)
    routes.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) })
    if (shape.labelHidden || text === '') return
    const rows = labelRows(text, shape.labelWidth - 12, shape.labelLines)
    const top = shape.labelY - (rows.length * 16) / 2
    // Behind each row of words, as in the map: the canvas, then every group area under the row painted again, so the line is cut to the words and the cut matches the group around it.
    const cutouts = rows.flatMap((row, i) => {
      const width = Math.ceil(textWidth(row, 'label')) + 8
      const box = { x: shape.labelX - width / 2, y: top + i * 16, width, height: 16 }
      const wash = geometry.groups.flatMap((g) => {
        const x1 = Math.max(box.x, g.x)
        const y1 = Math.max(box.y, g.y)
        const x2 = Math.min(box.x + box.width, g.x + g.width)
        const y2 = Math.min(box.y + box.height, g.y + g.height)
        return x2 > x1 && y2 > y1 ? [el('rect', { x: x1, y: y1, width: x2 - x1, height: y2 - y1, fill: washOf(p, g.hue) })] : []
      })
      return [el('rect', { ...box, fill: p.canvas }), ...wash]
    })
    const said = words(rows, { x: shape.labelX, top, lineHeight: 16, size: 12, fill: ink === p.yoursInk ? p.yoursText : p.text2, anchor: 'middle' })
    labels.push(el('g', { class: 'label' }, cutouts.join('') + said))
    routes.push({ x: shape.labelX - shape.labelWidth / 2, y: top, width: shape.labelWidth, height: rows.length * 16 })
  }
  for (const r of board.relationships) {
    const moved = geometry.edges.get(editedId(r.id))
    const shape = moved ?? geometry.edges.get(r.id)
    const was = moved ? geometry.edges.get(r.id) : undefined
    if (was)
      lines.push(
        el('path', {
          class: 'ghost',
          d: was.path,
          fill: 'none',
          stroke: p.line,
          'stroke-width': KIND_STYLE[r.kind].width,
          'stroke-dasharray': KIND_STYLE[r.kind].dash || undefined,
          opacity: 0.6,
        }),
      )
    const ends = `${names.get(moved ? (layer.reconnects.find((e) => e.relationshipId === r.id)?.from ?? r.from) : r.from) ?? r.from} to ${names.get(moved ? (layer.reconnects.find((e) => e.relationshipId === r.id)?.to ?? r.to) : r.to) ?? r.to}`
    if (shape) drawLine(shape, KIND_STYLE[r.kind], moved ? p.yoursInk : p.line, r.kind === 'unknown' ? `? ${r.label}` : r.label, ends)
  }
  for (const l of layer.links) {
    const shape = geometry.edges.get(`${MANUAL_PREFIX}${l.id}`)
    if (shape) drawLine(shape, MANUAL_STYLE, p.yoursInk, l.label === '' ? 'Your link' : l.label, `${names.get(l.from) ?? l.from} to ${names.get(l.to) ?? l.to}`)
  }

  const card = (label: string, summary: string, size: { width: number; height: number }, at: Point, edge: Attrs, lead: Attrs, lesson?: string) => {
    const inner = size.width - CARD_TEXT.padX * 2
    const title = wrap(label, inner, CARD_TEXT.titleChar, CARD_TEXT.titleLines)
    const x = at.x + CARD_TEXT.padX
    const top = at.y + CARD_TEXT.padY
    const body = wrap(summary, inner, CARD_TEXT.summaryChar, summaryLinesFor({ label, lesson }, size))
    parts.push(
      el(
        'g',
        { class: 'part', 'aria-label': label },
        el('title', {}, esc(label)) +
          el('rect', { x: at.x, y: at.y, width: size.width, height: size.height, rx: 12, fill: p.card, ...edge, ...lead }) +
          words(title, { x, top, lineHeight: CARD_TEXT.titleLine, size: 13, weight: 500, fill: p.text }) +
          words(summary === '' ? [] : body, {
            x,
            top: top + title.length * CARD_TEXT.titleLine + CARD_TEXT.gap,
            lineHeight: CARD_TEXT.summaryLine,
            size: 12,
            fill: p.text2,
          }),
      ),
    )
  }
  for (const c of board.components) {
    const r = rects[c.id]
    if (r)
      card(
        c.label,
        c.summary,
        r,
        r,
        { stroke: p.cardEdge, 'stroke-width': 1 },
        c.source.kind === 'agent-proposal' ? { 'stroke-dasharray': '4 3' } : {},
        c.lesson,
      )
  }
  for (const q of layer.proposals) {
    const r = rects[q.id]
    if (r) card(q.label, q.summary, r, r, { stroke: p.yoursInk, 'stroke-width': 1.5 }, { 'stroke-dasharray': MANUAL_STYLE.dash })
  }

  const ink = { fill: 'none', stroke: p.yoursInk, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const
  const mark = (m: Mark): string => {
    const g = (inner: string) => el('g', { class: 'mark', 'data-kind': m.kind }, el('title', {}, MARK_WORDS[m.kind]) + inner)
    switch (m.kind) {
      case 'stroke':
        return g(el('path', { d: cachedStrokePath(m), fill: p.yoursInk }))
      case 'rect':
        return g(el('rect', { x: m.x, y: m.y, width: m.width, height: m.height, rx: 6, ...ink }))
      case 'ellipse':
        return g(el('ellipse', { cx: m.x + m.width / 2, cy: m.y + m.height / 2, rx: m.width / 2, ry: m.height / 2, ...ink }))
      case 'arrow': {
        const ends = arrowEnds(m, scene)
        return ends ? g(el('path', { d: `M${num(ends.a.x)},${num(ends.a.y)}L${num(ends.b.x)},${num(ends.b.y)}${chevron(ends.a, ends.b)}`, ...ink })) : ''
      }
      case 'text':
        return g(
          words(wrap(m.text, m.width - 8, CHAR(15, true), Math.max(1, Math.floor((m.height - 4) / 22))), {
            x: m.x + 4,
            top: m.y + 2,
            lineHeight: 22,
            size: 15,
            weight: 500,
            fill: p.yoursText,
          }),
        )
      case 'sticky':
        return g(
          el('rect', { x: m.x, y: m.y, width: m.width, height: m.height, rx: 6, fill: p.sticky }) +
            words(wrap(m.text, m.width - 24, CHAR(13, false), Math.max(1, Math.floor((m.height - 24) / 20))), {
              x: m.x + 12,
              top: m.y + 12,
              lineHeight: 20,
              size: 13,
              fill: p.text,
            }),
        )
    }
  }
  const marks = layer.marks.map(mark)

  const frame = contentBounds(Object.values(rects), geometry.groups, layer.marks, [], routes) ?? { x: 0, y: 0, width: 0, height: 0 }
  const x0 = Math.floor(frame.x - MARGIN)
  const y0 = Math.floor(frame.y - MARGIN)
  const width = Math.ceil(frame.x + frame.width + MARGIN) - x0
  const height = Math.ceil(frame.y + frame.height + MARGIN) - y0
  const body = [
    el('title', {}, esc(board.title)),
    el('rect', { x: x0, y: y0, width, height, fill: p.canvas }),
    ...groups,
    ...lines,
    ...parts,
    ...labels,
    ...marks,
  ].join('\n')
  return `<svg${attrs({ xmlns: 'http://www.w3.org/2000/svg', viewBox: `${x0} ${y0} ${width} ${height}`, width, height, 'font-family': p.font })}>\n${body}\n</svg>\n`
}
