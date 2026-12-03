import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { emptyLayer, type Layer } from '../layer/model'
import { allBoards, clone, refundBoard, urlShortenerBoard } from '../layer/testBoards'
import { MANUAL_STYLE } from '../canvas/kinds'
import { strokePath } from '../whiteboard/stroke'
import { boardToSvg, type Palette } from './boardSvg'

const PALETTE: Palette = {
  font: "'Inter Variable', system-ui, sans-serif",
  canvas: '#fafafa',
  card: '#ffffff',
  cardEdge: '#8b8b8b',
  washes: ['rgba(106, 92, 245, 0.07)', 'rgba(242, 171, 19, 0.08)', 'rgba(28, 179, 148, 0.08)', 'rgba(123, 153, 178, 0.08)'],
  edges: ['rgba(106, 92, 245, 0.8)', 'rgba(242, 171, 19, 0.8)', 'rgba(28, 179, 148, 0.8)', 'rgba(124, 153, 184, 0.8)'],
  text: '#292929',
  text2: '#484b58',
  line: 'rgba(26, 27, 35, 0.6)',
  yoursInk: '#9c6400',
  yoursText: '#6d4500',
  sticky: '#f3e3c3',
}

const AT = '2026-11-14T00:00:00.000Z'

/** A layer with one of everything the user can add: a part, a link, a moved connection end, and every kind of mark. */
function busyLayer(board: Board): Layer {
  const [a, b, c] = board.components
  const layer = emptyLayer(board.id)
  layer.proposals = [
    { id: 'part-rate1234', label: 'Rate limiter', summary: 'Caps how many links one visitor can make.', x: 1400, y: 0, width: 240, height: 112, createdAt: AT },
  ]
  layer.links = [
    { id: 'link-mine00001', from: a!.id, to: b!.id, label: 'warms', createdAt: AT },
    { id: 'link-mine00002', from: c!.id, to: 'part-rate1234', label: '', createdAt: AT },
  ]
  layer.marks = [
    {
      id: 'mark-stroke001',
      kind: 'stroke',
      createdAt: AT,
      points: [
        { x: 0, y: -80 },
        { x: 40, y: -60 },
        { x: 90, y: -90 },
      ],
    },
    { id: 'mark-rect00001', kind: 'rect', createdAt: AT, x: -60, y: -140, width: 120, height: 60 },
    { id: 'mark-ellipse01', kind: 'ellipse', createdAt: AT, x: 200, y: -140, width: 100, height: 60 },
    { id: 'mark-arrow0001', kind: 'arrow', createdAt: AT, from: { type: 'part', id: a!.id }, to: { type: 'point', x: -300, y: -200 } },
    { id: 'mark-text00001', kind: 'text', createdAt: AT, x: -400, y: -300, width: 200, height: 40, text: 'Look at this part' },
    { id: 'mark-sticky001', kind: 'sticky', createdAt: AT, x: 400, y: -300, width: 200, height: 120, text: 'Why two caches?' },
  ]
  layer.reconnects = [{ id: 'edit-move00001', relationshipId: board.relationships[0]!.id, to: c!.id, createdAt: AT }]
  return layer
}

const parse = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml')
const box = (r: Element) => ({
  x: Number(r.getAttribute('x')),
  y: Number(r.getAttribute('y')),
  width: Number(r.getAttribute('width')),
  height: Number(r.getAttribute('height')),
})
const inside = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) =>
  a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.width <= b.x + b.width + 1e-6 && a.y + a.height <= b.y + b.height + 1e-6
const count = (doc: Document, selector: string) => doc.querySelectorAll(selector).length

describe('boardToSvg', () => {
  it('is a well-formed standalone SVG document for every example board', () => {
    for (const board of allBoards()) {
      const svg = boardToSvg(board, emptyLayer(board.id), PALETTE)
      const doc = parse(svg)
      expect(doc.querySelector('parsererror'), board.title).toBeNull()
      expect(doc.documentElement.localName).toBe('svg')
      expect(doc.documentElement.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg')
      expect(doc.documentElement.getAttribute('viewBox')).toMatch(/^-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+$/)
      expect(doc.querySelector('title')?.textContent).toBe(board.title)
    }
  })

  it('draws every part name, every group boundary with its name, and every line', () => {
    for (const board of allBoards()) {
      const doc = parse(boardToSvg(board, emptyLayer(board.id), PALETTE))
      const names = [...doc.querySelectorAll('.part')].map((p) => p.getAttribute('aria-label'))
      expect(names.sort(), board.title).toEqual(board.components.map((c) => c.label).sort())
      const text = doc.documentElement.textContent ?? ''
      for (const c of board.components) expect(text, `${board.title}: ${c.label}`).toContain(c.label.slice(0, 8))
      const groups = board.groups.filter((g) => board.components.some((c) => c.group === g.id))
      expect(count(doc, '.group')).toBe(groups.length)
      const groupNames = [...doc.querySelectorAll('.group')].map((g) => g.getAttribute('aria-label'))
      expect(groupNames.sort(), board.title).toEqual(groups.map((g) => g.label).sort())
      for (const g of groups) expect(text, `${board.title}: ${g.label}`).toContain(g.label.slice(0, 8))
      expect(count(doc, '.line'), board.title).toBe(board.relationships.length)
      for (const line of doc.querySelectorAll('.line')) {
        expect(line.querySelector('path')?.getAttribute('d')).toMatch(/^M/)
      }
    }
  })

  it('draws the visible words of a part in full, wrapped inside its card', () => {
    const board = urlShortenerBoard()
    const doc = parse(boardToSvg(board, emptyLayer(board.id), PALETTE))
    const first = board.components[0]!
    const part = [...doc.querySelectorAll('.part')].find((p) => p.getAttribute('aria-label') === first.label)!
    expect(part.querySelector('rect')).not.toBeNull()
    expect(part.textContent).toContain(first.label)
  })

  it('draws every user line, part, and mark, and the moved end of a connection', () => {
    const board = urlShortenerBoard()
    const layer = busyLayer(board)
    const doc = parse(boardToSvg(board, layer, PALETTE))
    expect(doc.querySelector('parsererror')).toBeNull()
    expect(count(doc, '.part')).toBe(board.components.length + 1)
    expect(doc.querySelector('.part[aria-label="Rate limiter"]')).not.toBeNull()
    expect(count(doc, '.line')).toBe(board.relationships.length + 2)
    expect(count(doc, '.mark')).toBe(layer.marks.length)
    for (const kind of ['stroke', 'rect', 'ellipse', 'arrow', 'text', 'sticky']) expect(count(doc, `.mark[data-kind="${kind}"]`), kind).toBe(1)
    const text = doc.documentElement.textContent ?? ''
    expect(text).toContain('Look at this part')
    expect(text).toContain('Why two caches?')
    // A user link reads as the map reads it: its own words, set apart by its dash and ink and not by a prefix.
    expect(text).toContain('warms')
    expect(text).not.toContain('You warms')
    expect(text).toContain('Your link')
    const mine = [...doc.querySelectorAll('.line[data-ink="yours"] path')].filter((p) => p.getAttribute('stroke-dasharray') === MANUAL_STYLE.dash)
    expect(mine.length).toBeGreaterThanOrEqual(2)
    // The moved connection is drawn once, in the user's ink.
    expect(count(doc, `.line[data-ink="yours"]`)).toBe(3)
  })

  it('has no reference to anything outside the file, no script, and no picture', () => {
    for (const board of allBoards()) {
      const svg = boardToSvg(board, busyLayerOrEmpty(board), PALETTE)
      expect(svg).not.toMatch(/href/i)
      expect(svg).not.toMatch(/url\(/i)
      expect(svg).not.toMatch(/<script/i)
      expect(svg).not.toMatch(/<image/i)
      expect(svg).not.toMatch(/<foreignObject/i)
      expect(svg).not.toMatch(/<style/i)
      expect(svg).not.toMatch(/@import/i)
      expect(svg).not.toMatch(/\son[a-z]+=/i)
      expect(svg).not.toMatch(/data:/i)
      // The one web address is the namespace.
      expect(svg.match(/https?:\/\/[^\s"']+/g)).toEqual(['http://www.w3.org/2000/svg'])
    }
  })

  it('escapes every word from the board and never reads it as markup or as an address', () => {
    const board = clone(urlShortenerBoard())
    const nasty = `<script>alert(1)</script> & "quoted" 'single' <img src=x onerror=y> https://evil.example/a?b=1&c=2\u0001`
    board.title = nasty
    board.components[0]!.label = nasty
    board.components[1]!.summary = nasty
    board.groups[0]!.label = nasty
    board.relationships[0]!.label = nasty
    const layer = busyLayer(board)
    layer.marks = layer.marks.map((m) => (m.kind === 'text' || m.kind === 'sticky' ? { ...m, text: nasty } : m))
    layer.links[0]!.label = nasty
    layer.proposals[0]!.label = nasty
    const svg = boardToSvg(board, layer, PALETTE)
    expect(svg).not.toContain('<script')
    expect(svg).not.toContain('<img')
    expect(svg).not.toMatch(/[^\P{Cc}\t\n\r]/u)
    expect(svg).toContain('&lt;script&gt;')
    expect(svg).toContain('&amp;')
    expect(svg).toContain('&quot;')
    expect(svg).toContain('&apos;')
    const doc = parse(svg)
    expect(doc.querySelector('parsererror')).toBeNull()
    expect(doc.querySelector('title')?.textContent).toBe(nasty.replace('\u0001', ''))
    expect(count(doc, 'script, img, image, a')).toBe(0)
  })

  it('gives the same file for the same board, layer, and palette, and leaves its inputs alone', () => {
    const board = refundBoard()
    const layer = busyLayerOrEmpty(board)
    const before = JSON.stringify([board, layer])
    const first = boardToSvg(board, layer, PALETTE)
    expect(boardToSvg(board, layer, PALETTE)).toBe(first)
    expect(boardToSvg(clone(board), clone(layer), { ...PALETTE })).toBe(first)
    expect(JSON.stringify([board, layer])).toBe(before)
  })

  it('takes every color from the palette, so a theme changes the colors and nothing else', () => {
    const board = urlShortenerBoard()
    const layer = busyLayer(board)
    const light = boardToSvg(board, layer, PALETTE)
    const dark = boardToSvg(board, layer, { ...PALETTE, canvas: '#121212', card: '#1c1c1c', text: '#eaeaea' })
    expect(light).toContain(PALETTE.canvas)
    expect(light).toContain(PALETTE.card)
    expect(dark).toContain('#121212')
    expect(dark).not.toContain(PALETTE.canvas)
    const strip = (s: string) => s.replace(/#[0-9a-f]{6}/g, '#')
    expect(strip(dark)).toBe(strip(light))
  })

  it('paints each group in its own hue, with no style reference left in the file', () => {
    const board = clone(urlShortenerBoard())
    expect(board.groups.length).toBeGreaterThanOrEqual(2)
    const svg = boardToSvg(board, emptyLayer(board.id), PALETTE)
    expect(svg).not.toContain('var(')
    const fills = [...parse(svg).querySelectorAll('.group > rect')].map((r) => r.getAttribute('fill'))
    expect(fills).toEqual(board.groups.map((_, i) => PALETTE.washes[i % 4]))
    expect(new Set(fills).size).toBeGreaterThanOrEqual(2)
    const outlines = [...parse(svg).querySelectorAll('.group > rect')].map((r) => r.getAttribute('stroke'))
    expect(outlines).toEqual(board.groups.map((_, i) => PALETTE.edges[i % 4]))
  })

  it('rounds an area and a card as the map does, names a group in ink, and writes a label at 12px', () => {
    const board = urlShortenerBoard()
    const doc = parse(boardToSvg(board, emptyLayer(board.id), PALETTE))
    expect(doc.querySelector('.group > rect')!.getAttribute('rx')).toBe('16')
    expect(doc.querySelector('.part > rect')!.getAttribute('rx')).toBe('12')
    expect(doc.querySelector('.group text')!.getAttribute('fill')).toBe(PALETTE.text)
    expect(doc.querySelector('.label text')!.getAttribute('font-size')).toBe('12')
  })

  it('draws a pen stroke with the same smoothing as the map, as a filled outline', () => {
    const board = urlShortenerBoard()
    const layer = busyLayer(board)
    const doc = parse(boardToSvg(board, layer, PALETTE))
    const pen = doc.querySelector('.mark[data-kind="stroke"] path')!
    const stroke = layer.marks.find((m) => m.kind === 'stroke')!
    expect(pen.getAttribute('d')).toBe(strokePath(stroke.points))
    expect(pen.getAttribute('d')).toContain('Q')
    expect(pen.getAttribute('fill')).toBe(PALETTE.yoursInk)
  })

  it('wraps a long unbroken word in linear time', () => {
    const board = urlShortenerBoard()
    const layer = busyLayer(board)
    const long = 'a'.repeat(2000)
    layer.marks = layer.marks.map((m) => (m.kind === 'text' || m.kind === 'sticky' ? { ...m, text: long } : m))
    layer.proposals[0]!.summary = long
    const board2 = clone(board)
    board2.components[0]!.summary = long.slice(0, 600)
    const start = performance.now()
    for (let i = 0; i < 5; i++) boardToSvg(board2, layer, PALETTE)
    expect(performance.now() - start).toBeLessThan(2500)
    const doc = parse(boardToSvg(board2, layer, PALETTE))
    expect(doc.querySelector('parsererror')).toBeNull()
  })

  it('breaks a line of emoji before it leaves its card', () => {
    const board = clone(urlShortenerBoard())
    board.components[0]!.summary = '\u{1F525}'.repeat(60)
    const doc = parse(boardToSvg(board, emptyLayer(board.id), PALETTE))
    const part = [...doc.querySelectorAll('.part')].find((p) => p.getAttribute('aria-label') === board.components[0]!.label)!
    const rect = part.querySelector('rect')!
    const inner = Number(rect.getAttribute('width')) - 28
    for (const t of part.querySelectorAll('text')) {
      const emoji = Array.from(t.textContent ?? '').filter((c) => c.codePointAt(0)! >= 0x1f000).length
      // An emoji is drawn about 1.25 em wide, and the summary is 12 px.
      expect(emoji * 12 * 1.25, t.textContent ?? '').toBeLessThanOrEqual(inner)
    }
  })

  it('cuts the line behind each row of a label, with the group area painted again as the map does, and needs no paint order', () => {
    const board = urlShortenerBoard()
    const svg = boardToSvg(board, busyLayer(board), PALETTE)
    expect(svg).not.toContain('paint-order')
    const doc = parse(svg)
    const groups = [...doc.querySelectorAll('.group rect')].map(box)
    const labels = [...doc.querySelectorAll('.label')]
    expect(labels.length).toBeGreaterThan(0)
    let twoRows = 0
    let overGroup = 0
    for (const label of labels) {
      const rects = [...label.querySelectorAll('rect')]
      const canvas = rects.filter((r) => r.getAttribute('fill') === PALETTE.canvas).map(box)
      const wash = rects.filter((r) => PALETTE.washes.includes(r.getAttribute('fill') ?? '')).map(box)
      const rows = [...label.querySelectorAll('text')]
      expect(canvas.length, 'one canvas rect for each row').toBe(rows.length)
      expect(rects.length).toBe(canvas.length + wash.length)
      // The rects come first, so the words are drawn over them.
      expect(label.lastElementChild?.tagName).toBe('text')
      rows.forEach((row, i) => {
        expect(row.getAttribute('stroke')).toBeNull()
        const cut = canvas[i]!
        const x = Number(row.getAttribute('x'))
        const y = Number(row.getAttribute('y'))
        expect(cut.height).toBe(16)
        expect(cut.width).toBeGreaterThan(8)
        expect(cut.x + cut.width / 2).toBeCloseTo(x, 1)
        // The baseline sits inside the row, and the rows are stacked without a gap.
        expect(y).toBeGreaterThan(cut.y)
        expect(y).toBeLessThan(cut.y + cut.height)
        if (i > 0) expect(cut.y).toBe(canvas[i - 1]!.y + 16)
      })
      for (const w of wash) {
        // A wash piece is the overlap of one group and one row, and nothing more.
        expect(canvas.some((c) => inside(w, c))).toBe(true)
        expect(groups.some((g) => inside(w, g))).toBe(true)
      }
      if (rows.length === 2) twoRows += 1
      if (wash.length > 0) overGroup += 1
    }
    expect(twoRows, 'a label of two rows').toBeGreaterThan(0)
    expect(overGroup, 'a label over a group').toBeGreaterThan(0)
  })

  it('shows where a moved connection ran before, dimmed, as the map does', () => {
    const board = urlShortenerBoard()
    const layer = busyLayer(board)
    const doc = parse(boardToSvg(board, layer, PALETTE))
    expect(count(doc, '.line[data-ink="yours"]')).toBe(3)
    const ghost = doc.querySelector('.ghost')!
    expect(ghost.getAttribute('opacity')).toBe('0.6')
    expect(ghost.getAttribute('stroke')).toBe(PALETTE.line)
    expect(count(doc, '.ghost')).toBe(1)
  })

  it('names every part and every mark with a title', () => {
    const board = urlShortenerBoard()
    const doc = parse(boardToSvg(board, busyLayer(board), PALETTE))
    for (const g of doc.querySelectorAll('.part, .mark')) expect(g.querySelector(':scope > title')?.textContent, g.getAttribute('class') ?? '').toBeTruthy()
    expect(doc.querySelector('.mark[data-kind="rect"] > title')?.textContent).toBe('Rectangle')
  })

  it('never gives the picture an infinite or empty frame', () => {
    const board = clone(urlShortenerBoard())
    board.components = []
    board.relationships = []
    board.groups = []
    const svg = boardToSvg(board, emptyLayer(board.id), PALETTE)
    expect(svg).not.toMatch(/Infinity|NaN/)
    expect(parse(svg).querySelector('parsererror')).toBeNull()
  })

  it('keeps every line, part, group, and mark inside the picture', () => {
    const board = urlShortenerBoard()
    const doc = parse(boardToSvg(board, busyLayer(board), PALETTE))
    const [x, y, w, h] = doc.documentElement.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number]
    expect(doc.documentElement.getAttribute('width')).toBe(String(w))
    expect(doc.documentElement.getAttribute('height')).toBe(String(h))
    for (const rect of doc.querySelectorAll('.part > rect, .group > rect, .mark > rect')) {
      const rx = Number(rect.getAttribute('x'))
      const ry = Number(rect.getAttribute('y'))
      expect(rx).toBeGreaterThanOrEqual(x)
      expect(ry).toBeGreaterThanOrEqual(y)
      expect(rx + Number(rect.getAttribute('width'))).toBeLessThanOrEqual(x + w)
      expect(ry + Number(rect.getAttribute('height'))).toBeLessThanOrEqual(y + h)
    }
  })
})

function busyLayerOrEmpty(board: Board): Layer {
  return board.components.length >= 3 && board.relationships.length > 0 ? busyLayer(board) : emptyLayer(board.id)
}
