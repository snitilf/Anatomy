import type { Board } from '../board/schema'
import { MANUAL_PREFIX, editedId } from '../canvas/buildGraph'
import { KIND_STYLE, MANUAL_STYLE } from '../canvas/kinds'
import { measuringByTable, textWidth, type TextStyle } from '../canvas/textMeasure'
import { solveMap } from '../feedback/build'
import { CARD_TEXT, summaryLinesFor } from '../layout/cards'
import type { Point, Rect } from '../layout/geometry'
import type { Layer, Mark } from '../layer/model'
import { arrowEnds, markBounds } from '../whiteboard/geometry'
import { PEN_SIZE, centerLine } from '../whiteboard/stroke'

/** The resolved colors of one theme, as plain color values. The file has no style sheet to look them up in. */
export interface Palette {
  font: string
  canvas: string
  card: string
  cardEdge: string
  wash: string
  groupEdge: string
  text: string
  text2: string
  text3: string
  line: string
  yoursInk: string
  yoursText: string
  sticky: string
}

const MARGIN = 32
const ARROW = { length: 9, half: 4 }

const num = (v: number) => String(Math.round(v * 100) / 100 + 0)
// Control characters and lone surrogates are not allowed in XML. Whitespace runs become one space.
const INVALID = /[^\P{Cc}\t\n\r]|\p{Cs}|[￾￿]/gu
const plain = (s: string) => s.replace(INVALID, '').replace(/\s+/g, ' ').trim()
const esc = (s: string) => plain(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

type Attrs = Record<string, string | number | undefined>
const attrs = (a: Attrs) =>
  Object.entries(a)
    .filter((e): e is [string, string | number] => e[1] !== undefined)
    .map(([k, v]) => ` ${k}="${typeof v === 'number' ? num(v) : esc(v)}"`)
    .join('')
const el = (name: string, a: Attrs, inner?: string) => (inner === undefined ? `<${name}${attrs(a)}/>` : `<${name}${attrs(a)}>${inner}</${name}>`)

/** The words of one style, in the sizes the map draws them: the table's size, scaled. */
const EM: Record<TextStyle, number> = { label: 11, title: 12 }

/** Breaks text into lines of at most `width`, at spaces, and ends the last line with an ellipsis when words are left over. */
function wrap(text: string, width: number, size: number, style: TextStyle, maxLines: number): string[] {
  const measure = (s: string) => (textWidth(s, style) * size) / EM[style]
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line === '' ? word : `${line} ${word}`
      if (measure(next) <= width) {
        line = next
        continue
      }
      if (line !== '') lines.push(line)
      line = word
      // A word wider than the line breaks where it must.
      while (measure(line) > width && [...line].length > 1) {
        const chars = [...line]
        let cut = chars.length - 1
        while (cut > 1 && measure(chars.slice(0, cut).join('')) > width) cut--
        lines.push(chars.slice(0, cut).join(''))
        line = chars.slice(cut).join('')
      }
    }
    lines.push(line)
  }
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  const last = [...(kept[maxLines - 1] ?? '')]
  while (last.length > 0 && measure(`${last.join('')}…`) > width) last.pop()
  kept[maxLines - 1] = `${last.join('').trimEnd()}…`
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
  halo?: string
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
          ...(w.halo ? { stroke: w.halo, 'stroke-width': 4, 'stroke-linejoin': 'round', 'paint-order': 'stroke' } : {}),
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

function draw(board: Board, layer: Layer, p: Palette): string {
  const { scene, geometry } = solveMap(board, layer)
  const { rects } = scene
  const parts: string[] = []
  const bounds: Rect[] = [...Object.values(rects), ...geometry.groups]

  const groups = geometry.groups.map((g) =>
    el(
      'g',
      { class: 'group', 'aria-label': g.label },
      el('rect', { x: g.x, y: g.y, width: g.width, height: g.height, rx: 12, fill: p.wash, stroke: p.groupEdge }) +
        words(wrap(g.label, g.width - 32, 12, 'title', 1), { x: g.x + 16, top: g.y + 12, lineHeight: 16, size: 12, weight: 500, fill: p.text3 }),
    ),
  )

  const lines: string[] = []
  const labels: string[] = []
  const names = new Map([...board.components.map((c) => [c.id, c.label] as const), ...layer.proposals.map((q) => [q.id, q.label] as const)])
  const drawLine = (shape: NonNullable<ReturnType<typeof geometry.edges.get>>, how: { dash: string; width: number }, ink: string, text: string, ends: string) => {
    const round = how.dash.startsWith('1.5') || how.dash === MANUAL_STYLE.dash
    lines.push(
      el(
        'g',
        { class: 'line', 'data-ink': ink === p.yoursInk ? 'yours' : undefined },
        el('title', {}, esc(text === '' ? ends : `${ends}: ${text}`)) +
          el('path', { d: shape.path, fill: 'none', stroke: ink, 'stroke-width': how.width, 'stroke-dasharray': how.dash || undefined, 'stroke-linecap': round ? 'round' : 'butt' }) +
          head(shape.points, ink),
      ),
    )
    bounds.push({ x: Math.min(...shape.points.map((q) => q.x)), y: Math.min(...shape.points.map((q) => q.y)), width: 0, height: 0 }, {
      x: Math.max(...shape.points.map((q) => q.x)),
      y: Math.max(...shape.points.map((q) => q.y)),
      width: 0,
      height: 0,
    })
    if (shape.labelHidden || text === '') return
    const rows = wrap(text, shape.labelWidth - 12, 11, 'label', shape.labelLines)
    const top = shape.labelY - (rows.length * 16) / 2
    labels.push(words(rows, { x: shape.labelX, top, lineHeight: 16, size: 11, fill: ink === p.yoursInk ? p.yoursText : p.text2, anchor: 'middle', halo: p.canvas }))
    bounds.push({ x: shape.labelX - shape.labelWidth / 2, y: top, width: shape.labelWidth, height: rows.length * 16 })
  }
  for (const r of board.relationships) {
    const moved = geometry.edges.get(editedId(r.id))
    const shape = moved ?? geometry.edges.get(r.id)
    const ends = `${names.get(moved ? (layer.reconnects.find((e) => e.relationshipId === r.id)?.from ?? r.from) : r.from) ?? r.from} to ${names.get(moved ? (layer.reconnects.find((e) => e.relationshipId === r.id)?.to ?? r.to) : r.to) ?? r.to}`
    if (shape) drawLine(shape, KIND_STYLE[r.kind], moved ? p.yoursInk : p.line, r.kind === 'unknown' ? `? ${r.label}` : r.label, ends)
  }
  for (const l of layer.links) {
    const shape = geometry.edges.get(`${MANUAL_PREFIX}${l.id}`)
    if (shape) drawLine(shape, MANUAL_STYLE, p.yoursInk, l.label === '' ? 'Your link' : `You ${l.label}`, `${names.get(l.from) ?? l.from} to ${names.get(l.to) ?? l.to}`)
  }

  const card = (label: string, summary: string, size: { width: number; height: number }, at: Point, edge: Attrs, lead: Attrs, lesson?: string) => {
    const inner = size.width - CARD_TEXT.padX * 2
    const title = wrap(label, inner, 13, 'title', CARD_TEXT.titleLines)
    const x = at.x + CARD_TEXT.padX
    const top = at.y + CARD_TEXT.padY
    const body = wrap(summary, inner, 12, 'label', summaryLinesFor({ label, lesson }, size))
    parts.push(
      el(
        'g',
        { class: 'part', 'aria-label': label },
        el('rect', { x: at.x, y: at.y, width: size.width, height: size.height, rx: 8, fill: p.card, ...edge, ...lead }) +
          words(title, { x, top, lineHeight: CARD_TEXT.titleLine, size: 13, weight: 500, fill: p.text }) +
          words(summary === '' ? [] : body, { x, top: top + title.length * CARD_TEXT.titleLine + CARD_TEXT.gap, lineHeight: CARD_TEXT.summaryLine, size: 12, fill: p.text2 }),
      ),
    )
  }
  for (const c of board.components) {
    const r = rects[c.id]
    if (r) card(c.label, c.summary, r, r, { stroke: p.cardEdge, 'stroke-width': 1 }, c.source.kind === 'agent-proposal' ? { 'stroke-dasharray': '4 3' } : {}, c.lesson)
  }
  for (const q of layer.proposals) {
    const r = rects[q.id]
    if (r) card(q.label, q.summary, r, r, { stroke: p.yoursInk, 'stroke-width': 1.5 }, { 'stroke-dasharray': MANUAL_STYLE.dash })
  }

  const ink = { fill: 'none', stroke: p.yoursInk, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const
  const mark = (m: Mark): string => {
    const g = (inner: string) => el('g', { class: 'mark', 'data-kind': m.kind }, inner)
    switch (m.kind) {
      case 'stroke':
        return g(el('path', { d: centerLine(m.points), ...ink, 'stroke-width': PEN_SIZE }))
      case 'rect':
        return g(el('rect', { x: m.x, y: m.y, width: m.width, height: m.height, rx: 6, ...ink }))
      case 'ellipse':
        return g(el('ellipse', { cx: m.x + m.width / 2, cy: m.y + m.height / 2, rx: m.width / 2, ry: m.height / 2, ...ink }))
      case 'arrow': {
        const ends = arrowEnds(m, scene)
        return ends ? g(el('path', { d: `M${num(ends.a.x)},${num(ends.a.y)}L${num(ends.b.x)},${num(ends.b.y)}${chevron(ends.a, ends.b)}`, ...ink })) : ''
      }
      case 'text':
        return g(words(wrap(m.text, m.width - 8, 15, 'title', Math.max(1, Math.floor((m.height - 4) / 22))), { x: m.x + 4, top: m.y + 2, lineHeight: 22, size: 15, weight: 500, fill: p.yoursText }))
      case 'sticky':
        return g(
          el('rect', { x: m.x, y: m.y, width: m.width, height: m.height, rx: 6, fill: p.sticky }) +
            words(wrap(m.text, m.width - 24, 13, 'label', Math.max(1, Math.floor((m.height - 24) / 20))), { x: m.x + 12, top: m.y + 12, lineHeight: 20, size: 13, fill: p.text }),
        )
    }
  }
  const marks = layer.marks.map(mark)
  for (const m of layer.marks) {
    const box = markBounds(m, scene)
    if (box) bounds.push(box)
  }

  const x0 = Math.floor(Math.min(...bounds.map((b) => b.x)) - MARGIN)
  const y0 = Math.floor(Math.min(...bounds.map((b) => b.y)) - MARGIN)
  const width = Math.ceil(Math.max(...bounds.map((b) => b.x + b.width)) + MARGIN) - x0
  const height = Math.ceil(Math.max(...bounds.map((b) => b.y + b.height)) + MARGIN) - y0
  const body = [el('title', {}, esc(board.title)), el('rect', { x: x0, y: y0, width, height, fill: p.canvas }), ...groups, ...lines, ...parts, ...labels, ...marks].join('\n')
  return `<svg${attrs({ xmlns: 'http://www.w3.org/2000/svg', viewBox: `${x0} ${y0} ${width} ${height}`, width, height, 'font-family': p.font })}>\n${body}\n</svg>\n`
}
