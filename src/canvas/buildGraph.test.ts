import { describe, expect, it } from 'vitest'
import fortyText from '../../e2e/fixtures/forty-parts.board.json?raw'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import { CARD_SIZE, placeCards } from '../layout/cards'
import type { Point, Rect } from '../layout/geometry'
import { anatomyBoard, refundBoard } from '../layer/testBoards'
import { assembleGraph, buildGraph, type EdgeData, computeGeometry, GraphCache, moveCard } from './buildGraph'
import { MAX_WIDTH, RunIndex } from './labelPlacement'

const forty = (): Board => {
  const r = parseBoard(fortyText)
  if (!r.ok) throw new Error('fixture board is invalid')
  return r.board
}

function setup(board: Board) {
  const positions = placeCards(board, { positions: {}, sizes: {} })
  const geometry = computeGeometry(board, positions)
  const cache = new GraphCache()
  const noCounts = new Map<string, number>()
  const build = (pos: Record<string, Rect>, geo = geometry, held?: string) => assembleGraph(board, pos, geo, undefined, undefined, [], noCounts, cache, held)
  return { positions, geometry, build }
}

describe.each([
  ['a small board', refundBoard],
  ['a large board', forty],
])('moving one card on %s', (_name, load) => {
  const board = load()
  const touching = (id: string) => board.relationships.filter((r) => r.from === id || r.to === id).map((r) => r.id)
  // The card with the most connections makes the clearest case.
  const id = [...board.components].sort((a, b) => touching(b.id).length - touching(a.id).length)[0]!.id

  it('redraws only the connections of that card and its group', () => {
    const { positions, geometry } = setup(board)
    const next = { ...positions, [id]: { ...positions[id]!, x: positions[id]!.x + 40, y: positions[id]!.y + 30 } }
    const after = moveCard(board, geometry, next, id)
    const mine = new Set(touching(id))
    expect(mine.size).toBeGreaterThan(0)
    for (const [edgeId, shape] of geometry.edges) {
      if (mine.has(edgeId)) expect(after.edges.get(edgeId)).not.toBe(shape)
      else expect(after.edges.get(edgeId)).toBe(shape)
    }
    const group = board.components.find((c) => c.id === id)?.group
    after.groups.forEach((g, i) => {
      if (g.id === group) expect(g).not.toBe(geometry.groups[i])
      else expect(g).toBe(geometry.groups[i])
    })
  })

  it('hides the connections of the moved card without solving them again', () => {
    const { positions, geometry, build } = setup(board)
    const next = { ...positions, [id]: { ...positions[id]!, x: positions[id]!.x + 40, y: positions[id]!.y + 30 } }
    const after = moveCard(board, geometry, next, id)
    for (const edgeId of touching(id)) {
      const before = geometry.edges.get(edgeId)!
      const shape = after.edges.get(edgeId)!
      expect(shape.cheap).toBe(true)
      expect(shape.path).toBe(before.path)
    }
    // A second frame of the same drag keeps the same objects, so nothing is redrawn.
    const again = moveCard(board, after, { ...next, [id]: { ...next[id]!, x: next[id]!.x + 5 } }, id)
    for (const edgeId of touching(id)) expect(again.edges.get(edgeId)).toBe(after.edges.get(edgeId))
    const hidden = new Set(
      build(next, after, id)
        .edges.filter((e) => e.hidden)
        .map((e) => e.id),
    )
    expect(hidden).toEqual(new Set(touching(id)))
  })

  it('hands React Flow the same objects for everything that did not change', () => {
    const { positions, geometry, build } = setup(board)
    const first = build(positions)
    const next = { ...positions, [id]: { ...positions[id]!, x: positions[id]!.x + 40, y: positions[id]!.y + 30 } }
    const movedGeometry = moveCard(board, geometry, next, id)
    const second = build(next, movedGeometry, id)
    const mine = new Set(touching(id))
    const group = board.components.find((c) => c.id === id)?.group
    for (const node of first.nodes) {
      const again = second.nodes.find((n) => n.id === node.id)!
      const changed = node.id === id || node.id === (group === undefined ? '' : `group:${group}`)
      expect(again === node).toBe(!changed)
    }
    for (const edge of first.edges) {
      const again = second.edges.find((e) => e.id === edge.id)!
      if (mine.has(edge.id) || again === edge) {
        expect(again === edge).toBe(!mine.has(edge.id))
        continue
      }
      // A label near the edge of the moved card's group sees that group change size: only its tint differs,
      // and the label lies within reach of the group's old or new edge.
      expect(group).toBeDefined()
      expect({ ...again.data, tint: '' }).toEqual({ ...edge.data, tint: '' })
      expect(again.data!.tint).not.toBe(edge.data!.tint)
      expect(edge.data!.tint !== '' || again.data!.tint !== '').toBe(true)
      const reach = MAX_WIDTH / 2 + 8
      const near = [geometry, movedGeometry].some((geo) => {
        const g = geo.groups.find((b) => b.id === group)!
        const { labelX, labelY } = edge.data as unknown as EdgeData
        return labelX > g.x - reach && labelX < g.x + g.width + reach && labelY > g.y - reach && labelY < g.y + g.height + reach
      })
      expect(near).toBe(true)
    }
  })

  it('returns the same objects when nothing changed', () => {
    const { positions, build } = setup(board)
    const first = build(positions)
    const second = build(positions)
    expect(second.nodes.every((n, i) => n === first.nodes[i])).toBe(true)
    expect(second.edges.every((e, i) => e === first.edges[i])).toBe(true)
  })
})

describe('a walkthrough', () => {
  it('never dims the selected card or the card being held', () => {
    const board = refundBoard()
    const [a, b, c] = board.components
    const positions = placeCards(board, { positions: {}, sizes: {} })
    const geometry = computeGeometry(board, positions)
    const highlight = new Set([a!.id])
    const build = (selection: Parameters<typeof assembleGraph>[3], held?: string) =>
      assembleGraph(board, positions, geometry, selection, highlight, [], new Map(), new GraphCache(), held)
    const dimmed = (graph: ReturnType<typeof build>, id: string) => (graph.nodes.find((n) => n.id === id)!.data as { dimmed: boolean }).dimmed
    const plain = build(undefined)
    expect(dimmed(plain, a!.id)).toBe(false)
    expect(dimmed(plain, b!.id)).toBe(true)
    expect(dimmed(build({ type: 'component', id: b!.id }), b!.id)).toBe(false)
    expect(dimmed(build(undefined, c!.id), c!.id)).toBe(false)
    expect(dimmed(build(undefined, c!.id), b!.id)).toBe(true)
  })
})

describe('softening the lines while a part is selected', () => {
  const board = refundBoard()
  const positions = placeCards(board, { positions: {}, sizes: {} })
  const geometry = computeGeometry(board, positions)
  const part = board.components.find((c) => board.relationships.some((r) => r.from === c.id || r.to === c.id))!
  const build = (selection: Parameters<typeof assembleGraph>[3], held?: string, highlight?: ReadonlySet<string>) =>
    assembleGraph(board, positions, geometry, selection, highlight, [], new Map(), new GraphCache(), held)
  const faded = (graph: ReturnType<typeof build>) => new Map(graph.edges.map((e) => [e.id, (e.data as { faded: boolean }).faded]))

  it('keeps the lines of the selected part strong and softens the rest', () => {
    const result = faded(build({ type: 'component', id: part.id }))
    for (const r of board.relationships) expect(result.get(r.id)).toBe(r.from !== part.id && r.to !== part.id)
    expect([...result.values()].some(Boolean)).toBe(true)
  })

  it('softens nothing without a selected part, while a card is held, or during a walkthrough', () => {
    expect([...faded(build(undefined)).values()].every((f) => !f)).toBe(true)
    expect([...faded(build({ type: 'component', id: part.id }, part.id)).values()].every((f) => !f)).toBe(true)
    expect([...faded(build({ type: 'component', id: part.id }, undefined, new Set([part.id]))).values()].every((f) => !f)).toBe(true)
  })
})

describe('the spotlight on a selection', () => {
  const board = refundBoard()
  const positions = placeCards(board, { positions: {}, sizes: {} })
  const geometry = computeGeometry(board, positions)
  const build = (selection: Parameters<typeof assembleGraph>[3]) =>
    assembleGraph(board, positions, geometry, selection, undefined, [], new Map(), new GraphCache())
  const fadedCards = (graph: ReturnType<typeof build>) => graph.nodes.filter((n) => n.type === 'card' && (n.data as { faded: boolean }).faded).map((n) => n.id)

  it('keeps a selected part and its neighbors, and steps every other card back', () => {
    const part = board.relationships[0]!.from
    const near = new Set([part, ...board.relationships.flatMap((r) => (r.from === part ? [r.to] : r.to === part ? [r.from] : []))])
    const faded = fadedCards(build({ type: 'component', id: part }))
    expect(faded.some((id) => near.has(id))).toBe(false)
    expect(faded.length).toBe(board.components.length - near.size)
  })

  it('keeps the two ends of a selected line and fades the other lines and cards', () => {
    const r = board.relationships[0]!
    const graph = build({ type: 'relationship', id: r.id })
    const lines = new Map(graph.edges.map((e) => [e.id, (e.data as { faded: boolean }).faded]))
    expect(lines.get(r.id)).toBe(false)
    expect(board.relationships.filter((x) => x.id !== r.id).every((x) => lines.get(x.id) === true)).toBe(true)
    const faded = fadedCards(graph)
    expect(faded).not.toContain(r.from)
    expect(faded).not.toContain(r.to)
    expect(faded.length).toBe(board.components.length - 2)
  })

  it('fades nothing with no selection', () => {
    expect(fadedCards(build(undefined))).toEqual([])
  })
})

describe('arrowheads', () => {
  it('share one marker object per color', () => {
    const { edges } = buildGraph(forty(), placeCards(forty(), { positions: {}, sizes: {} }), undefined)
    const byColor = new Map<string, unknown>()
    for (const e of edges) {
      const marker = e.markerEnd as { color: string }
      const seen = byColor.get(marker.color)
      if (seen) expect(marker).toBe(seen)
      else byColor.set(marker.color, marker)
    }
    expect(byColor.size).toBeLessThan(edges.length)
  })

  it('are sized in board units, so a line of any width carries the same head', () => {
    for (const board of [refundBoard(), forty()]) {
      const { edges } = buildGraph(board, placeCards(board, { positions: {}, sizes: {} }), undefined)
      expect(edges.length).toBeGreaterThan(0)
      for (const e of edges) expect(e.markerEnd).toMatchObject({ markerUnits: 'userSpaceOnUse', width: 20, height: 20 })
    }
  })
})

describe('where a walkthrough starts', () => {
  it('marks the first part of each walkthrough, with the names of its walkthroughs', () => {
    const board = refundBoard()
    const { nodes } = buildGraph(board, placeCards(board, { positions: {}, sizes: {} }), undefined)
    const starts = Object.fromEntries(nodes.filter((n) => n.type === 'card').map((n) => [n.id, (n.data as { starts?: string[] }).starts]))
    expect(starts['refund-request']).toEqual(['Approve and pay'])
    expect(starts['payout-ledger']).toEqual(['A repeated payout is blocked'])
    expect(starts['policy-check']).toEqual([])
  })

  it('puts the mark in a corner of the card that the card can hold it in, and only on parts that start a walkthrough', () => {
    const board = refundBoard()
    const { nodes } = buildGraph(board, placeCards(board, { positions: {}, sizes: {} }), undefined)
    for (const n of nodes.filter((n) => n.type === 'card')) {
      const data = n.data as { starts: string[]; startCorner: string }
      expect(['tr', 'tl', 'br']).toContain(data.startCorner)
      if (data.starts.length === 0) expect(data.startCorner).toBe('tr')
    }
  })

  it('keeps the mark off the corner where the count of notes sits', () => {
    const board = refundBoard()
    const rects = placeCards(board, { positions: {}, sizes: {} })
    const corner = (notes: number) => {
      const { nodes } = buildGraph(board, rects, undefined, undefined, [], new Map([['refund-request', notes]]))
      return (nodes.find((n) => n.id === 'refund-request')!.data as { startCorner: string }).startCorner
    }
    expect(corner(0)).toBe('tr')
    expect(corner(1)).not.toBe('tr')
    expect(corner(12)).not.toBe('tr')
  })

  it('says so in the description a screen reader reads after the summary', () => {
    const board = refundBoard()
    const { nodes } = buildGraph(board, placeCards(board, { positions: {}, sizes: {} }), undefined)
    const description = (id: string) =>
      (nodes.find((n) => n.id === id)?.domAttributes as { 'aria-description'?: string } | undefined)?.['aria-description'] ?? ''
    expect(description('refund-request')).toContain('Starts the walkthrough Approve and pay.')
    expect(description('refund-request')).toContain(board.components.find((c) => c.id === 'refund-request')!.summary)
    expect(description('policy-check')).not.toContain('Starts')
  })

  it('ends the description with how many connections a card has and which way they run, the way the map draws them', () => {
    const board = refundBoard()
    const rects = placeCards(board, { positions: {}, sizes: {} })
    const [a, b, c] = board.components.map((x) => x.id) as [string, string, string]
    const link = { id: 'link:one', from: a, to: b, label: '', createdAt: '2026-01-01T00:00:00.000Z' }
    const rel = board.relationships[0]!
    const reconnect = { id: 'edit:one', relationshipId: rel.id, to: c, createdAt: '2026-01-01T00:00:00.000Z' }
    const proposal = { id: 'part:mine', label: 'Mine', summary: 'My own part.', x: 0, y: 0, width: 200, height: 80, createdAt: '2026-01-01T00:00:00.000Z' }
    const user = { proposals: [proposal], reconnects: [reconnect], marks: [] }
    const { nodes } = assembleGraph(
      board,
      { ...rects, [proposal.id]: { x: 0, y: 0, width: 200, height: 80 } },
      computeGeometry(board, rects, [link]),
      undefined,
      undefined,
      [link, { ...link, id: 'link:two', to: proposal.id }],
      new Map(),
      new GraphCache(),
      undefined,
      undefined,
      user,
    )
    const description = (id: string) =>
      (nodes.find((n) => n.id === id)?.domAttributes as { 'aria-description'?: string } | undefined)?.['aria-description'] ?? ''
    const ends = [...board.relationships.map((r) => (r.id === rel.id ? { from: r.from, to: c } : r)), link, { ...link, to: proposal.id }]
    for (const id of [...board.components.map((x) => x.id), proposal.id]) {
      const out = ends.filter((r) => r.from === id).length
      const into = ends.filter((r) => r.to === id).length
      const all = out + into
      const noun = all === 1 ? 'connection' : 'connections'
      const words = description(id)
      if (all === 0) expect(words).not.toContain('connection')
      else if (out === 0 || into === 0) expect(words.endsWith(` ${all} ${noun} ${out === 0 ? 'in' : 'out'}.`)).toBe(true)
      else expect(words.endsWith(` ${all} ${noun}: ${out} out, ${into} in.`)).toBe(true)
    }
    expect(description(proposal.id)).toMatch(/1 connection in\.$/)
  })

  it('leaves a link whose other end is not on the map out of the count', () => {
    const board = refundBoard()
    const rects = placeCards(board, { positions: {}, sizes: {} })
    // The other end was removed after the link was drawn, so the map drops the line and the count follows.
    const link = { id: 'link:gone', from: 'refund-request', to: 'part:gone', label: '', createdAt: '2026-01-01T00:00:00.000Z' }
    const { nodes } = buildGraph(board, rects, undefined, undefined, [link])
    const description = (nodes.find((n) => n.id === 'refund-request')?.domAttributes as { 'aria-description'?: string } | undefined)?.['aria-description'] ?? ''
    expect(description.endsWith(' 1 connection out.')).toBe(true)
  })
})

describe('RunIndex', () => {
  it('finds the runs through a box the same way a plain scan does', () => {
    const index = new RunIndex()
    const lines: [Point, Point][][] = []
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let owner = 0; owner < 6; owner++) {
      const runs: [Point, Point][] = Array.from({ length: 30 }, () => {
        const a = { x: Math.round(random() * 1500 - 300), y: Math.round(random() * 900 - 200) }
        return random() < 0.5 ? [a, { x: a.x + Math.round(random() * 300 - 150) + 1, y: a.y }] : [a, { x: a.x, y: a.y + Math.round(random() * 300 - 150) + 1 }]
      })
      lines.push(runs)
      index.add(owner, runs)
    }
    for (let i = 0; i < 80; i++) {
      const box = { x: random() * 1200 - 200, y: random() * 700 - 100, width: 20 + random() * 200, height: 20 + random() * 120 }
      const skip = i % 7 === 6 ? -1 : i % 6
      let expected = false
      lines.forEach((runs, owner) => {
        if (owner === skip) return
        for (const [p, q] of runs) {
          if (Math.max(p.x, q.x) > box.x && Math.min(p.x, q.x) < box.x + box.width && Math.max(p.y, q.y) > box.y && Math.min(p.y, q.y) < box.y + box.height)
            expected = true
        }
      })
      expect(index.hits(box, skip)).toBe(expected)
    }
  })
})

describe.each([
  ['a small board', refundBoard],
  ['a large board', forty],
])('the full build after a card is dropped on %s', (_name, load) => {
  const board = load()
  const touching = (id: string) => board.relationships.filter((r) => r.from === id || r.to === id).map((r) => r.id)
  const id = [...board.components].sort((a, b) => touching(b.id).length - touching(a.id).length)[0]!.id
  const mine = new Set(touching(id))
  const start = () => {
    const positions = placeCards(board, { positions: {}, sizes: {} })
    return { positions, solved: computeGeometry(board, positions) }
  }
  const drop = (to: Point) => {
    const { positions, solved } = start()
    const next = { ...positions, [id]: { ...positions[id]!, ...to } }
    // What the map shows during the drag, and then the build that follows the drop.
    const cheap = moveCard(board, solved, next, id)
    return { solved, next, cheap, after: computeGeometry(board, next, [], cheap) }
  }

  it('leaves every unrelated connection exactly where it was when the card lands in free space', () => {
    const far = drop({ x: 6000, y: 6000 })
    for (const [edgeId, shape] of far.solved.edges) {
      if (mine.has(edgeId)) continue
      // The line stays where it was. Its label may move off a spot that a re-routed line of the moved card now crosses.
      const kept = far.after.edges.get(edgeId)!
      expect(kept.path).toBe(shape.path)
      expect(kept.points).toEqual(shape.points)
    }
  })

  it('solves the connections of the moved card again, with a placed label', () => {
    const far = drop({ x: 6000, y: 6000 })
    for (const edgeId of mine) {
      const shape = far.after.edges.get(edgeId)!
      expect(shape.cheap).toBeUndefined()
      expect(shape).not.toBe(far.solved.edges.get(edgeId))
    }
  })

  it('gives a label a new place when the moved card now covers it, and keeps the others', () => {
    const { solved, positions } = start()
    // Land the card on the label of a connection that is not its own.
    const victim = [...solved.edges.values()].find((s) => !mine.has(s.id) && s.from !== id && s.to !== id)!
    const to = { x: victim.labelX - CARD_SIZE.width / 2, y: victim.labelY - CARD_SIZE.height / 2 + 20 }
    const next = { ...positions, [id]: { ...positions[id]!, ...to } }
    const after = computeGeometry(board, next, [], moveCard(board, solved, next, id))
    const label = after.edges.get(victim.id)!
    // The label that sat under the landed card gets a new place. The pill is not drawn where the old one was.
    expect(label).not.toBe(victim)
    expect(label.labelX !== victim.labelX || label.labelY !== victim.labelY).toBe(true)
    // Every unrelated connection that the card did not touch is the same object as before.
    let kept = 0
    for (const [edgeId, shape] of solved.edges) {
      if (mine.has(edgeId)) continue
      if (after.edges.get(edgeId) === shape) kept++
    }
    expect(kept).toBeGreaterThan(0)
  })

  it('draws the same picture as a first build when nothing moved', () => {
    const { positions, solved } = start()
    const again = computeGeometry(board, positions, [], solved)
    for (const [edgeId, shape] of solved.edges) expect(again.edges.get(edgeId)).toBe(shape)
  })

  it('never keeps the cheap line from the drag, even when the card returns to its start', () => {
    const { positions, solved } = start()
    const away = { ...positions, [id]: { ...positions[id]!, x: positions[id]!.x + 30, y: positions[id]!.y + 30 } }
    const cheap = moveCard(board, solved, away, id)
    const back = moveCard(board, cheap, positions, id)
    const after = computeGeometry(board, positions, [], back)
    for (const edgeId of mine) expect(after.edges.get(edgeId)!.cheap).toBeUndefined()
  })

  it('marks the labels of the moved card as moving until the full build', () => {
    const { positions, solved } = start()
    const away = { ...positions, [id]: { ...positions[id]!, x: positions[id]!.x + 40, y: positions[id]!.y + 30 } }
    const cheap = moveCard(board, solved, away, id)
    const build = (geometry: typeof cheap) => assembleGraph(board, away, geometry, undefined, undefined, [], new Map(), new GraphCache(), id).edges
    for (const edge of build(cheap)) expect((edge.data as { moving: boolean }).moving).toBe(mine.has(edge.id))
    for (const edge of build(computeGeometry(board, away, [], cheap))) expect((edge.data as { moving: boolean }).moving).toBe(false)
  })
})

describe('card sizes', () => {
  it('draws a resized card at its size, grows its group, and solves its lines again', () => {
    const board = refundBoard()
    const grouped = board.components.find((c) => c.group !== undefined)!
    const rects = placeCards(board, { positions: {}, sizes: {} })
    const before = computeGeometry(board, rects)
    const big = { ...rects, [grouped.id]: { ...rects[grouped.id]!, width: 480, height: 320 } }
    const after = computeGeometry(board, big, [], before)
    const node = assembleGraph(board, big, after, undefined, undefined, [], new Map(), new GraphCache()).nodes.find((n) => n.id === grouped.id)!
    expect(node).toMatchObject({ width: 480, height: 320, measured: { width: 480, height: 320 } })
    const group = after.groups.find((g) => g.id === grouped.group)!
    expect(group.x + group.width).toBeGreaterThanOrEqual(big[grouped.id]!.x + 480)
    expect(group.y + group.height).toBeGreaterThanOrEqual(big[grouped.id]!.y + 320)
    const own = board.relationships.find((r) => r.from === grouped.id || r.to === grouped.id)
    if (own) expect(after.edges.get(own.id)).not.toBe(before.edges.get(own.id))
  })
})

describe('the user layer on the map', () => {
  const board = refundBoard()
  const iso = '2026-01-01T00:00:00.000Z'
  const rects: Record<string, Rect> = { ...placeCards(board, { positions: {}, sizes: {} }), 'part-abcdef': { x: -600, y: -400, width: 240, height: 112 } }
  const proposal = { id: 'part-abcdef', label: 'Cache', summary: '', x: -600, y: -400, width: 240, height: 112, createdAt: iso }
  const rel = board.relationships[0]!
  const third = board.components.find((c) => c.id !== rel.from && c.id !== rel.to)!.id
  const link = { id: 'link-abcdef', from: 'part-abcdef', to: rel.from, label: '', createdAt: iso }
  const reconnect = { id: 'edit-abcdef', relationshipId: rel.id, to: third, createdAt: iso }
  const sticky = { id: 'mark-abcdef', createdAt: iso, kind: 'sticky' as const, x: 10, y: 20, width: 176, height: 128, text: 'Hi' }

  it('routes links to proposed parts, and keeps lines out of them', () => {
    const geometry = computeGeometry(board, rects, [link])
    const shape = geometry.edges.get('manual:link-abcdef')
    expect(shape).toBeDefined()
    const inside = (p: Point, r: Rect) => p.x > r.x + 1 && p.x < r.x + r.width - 1 && p.y > r.y + 1 && p.y < r.y + r.height - 1
    for (const s of geometry.edges.values()) expect(s.points.some((p) => inside(p, rects['part-abcdef']!))).toBe(false)
  })

  it('draws a moved connection where the user put it, with its original dimmed under it and its label on the new line', () => {
    const geometry = computeGeometry(board, rects, [], undefined, [reconnect])
    const moved = geometry.edges.get(`edit:${rel.id}`)
    expect(moved).toMatchObject({ from: rel.from, to: third })
    expect(moved!.labelWidth).toBeGreaterThan(0)
    expect(geometry.edges.get(rel.id)!.labelWidth).toBe(0)
    const { edges } = assembleGraph(board, rects, geometry, undefined, undefined, [], new Map(), new GraphCache(), undefined, undefined, {
      proposals: [proposal],
      reconnects: [reconnect],
      marks: [],
    })
    const edge = edges.find((e) => e.id === rel.id)!
    expect(edge).toMatchObject({ source: rel.from, target: third, data: { edited: true, ghost: geometry.edges.get(rel.id)!.path, path: moved!.path } })
  })

  it('a later build keeps its lines, and drops the moved line once the edit is gone', () => {
    const edited = computeGeometry(board, rects, [], undefined, [reconnect])
    const back = computeGeometry(board, rects, [], edited, [])
    expect(back.edges.has(`edit:${rel.id}`)).toBe(false)
    expect(back.edges.get(rel.id)!.labelWidth).toBeGreaterThan(0)
  })

  it('adds proposed parts, text, and sticky notes as nodes, and draws a note in motion where it is', () => {
    const geometry = computeGeometry(board, rects)
    const { nodes } = assembleGraph(board, rects, geometry, { type: 'mark', id: sticky.id }, undefined, [], new Map(), new GraphCache(), undefined, undefined, {
      proposals: [proposal],
      reconnects: [],
      marks: [sticky],
      moving: { id: sticky.id, x: 50, y: 60 },
    })
    expect(nodes.find((n) => n.id === 'part-abcdef')).toMatchObject({ type: 'proposal', position: { x: -600, y: -400 } })
    expect(nodes.find((n) => n.id === 'mark:mark-abcdef')).toMatchObject({ type: 'mark-sticky', position: { x: 50, y: 60 }, selected: true })
  })

  it('marks a proposed part that the playing step lights, and no other', () => {
    const geometry = computeGeometry(board, rects)
    const build = (lit: string[]) =>
      assembleGraph(board, rects, geometry, undefined, new Set(lit), [], new Map(), new GraphCache(), undefined, undefined, {
        proposals: [proposal],
        reconnects: [],
        marks: [],
      }).nodes.find((n) => n.id === 'part-abcdef')
    expect(build(['part-abcdef'])).toMatchObject({ data: { highlighted: true } })
    expect(build([third])).toMatchObject({ data: { highlighted: false } })
    expect(build([])).toMatchObject({ data: { highlighted: false } })
  })
})

describe('a kept line after another card moves', () => {
  it('meets its cards where a fresh build would put it, so a shared side is shared the same way', () => {
    const base = forty()
    const [a, b, c, d] = base.components.slice(0, 4).map((x) => ({ ...x, group: undefined }))
    const rel = base.relationships[0]!
    const board: Board = {
      ...base,
      groups: [],
      components: [a!, b!, c!, d!],
      relationships: [b!, c!, d!].map((t, k) => ({ ...rel, id: `r${k}`, from: a!.id, to: t.id, label: 'x' })),
    }
    const size = { width: 240, height: 112 }
    const at = (x: number, y: number): Rect => ({ x, y, ...size })
    const positions: Record<string, Rect> = { [a!.id]: at(0, 300), [b!.id]: at(600, 0), [c!.id]: at(600, 300), [d!.id]: at(600, 600) }
    const before = computeGeometry(board, positions)
    // D moves above B: A's order of anchors on its right side changes.
    const next = { ...positions, [d!.id]: at(600, -300) }
    const fresh = computeGeometry(board, next)
    const kept = computeGeometry(board, next, [], before)
    for (const [edgeId, shape] of fresh.edges) {
      const other = kept.edges.get(edgeId)!
      expect(other.points[0], edgeId).toEqual(shape.points[0])
      expect(other.points[other.points.length - 1], edgeId).toEqual(shape.points[shape.points.length - 1])
      expect(other.crowded, edgeId).toBe(shape.crowded)
    }
  })
})

describe('a hidden label after room frees up', () => {
  it('is placed again by the next build, when its line stays', () => {
    const board = refundBoard()
    const positions = placeCards(board, { positions: {}, sizes: {} })
    const before = computeGeometry(board, positions)
    const shown = [...before.edges.values()].find((e) => e.labelWidth > 0 && !e.labelHidden)!
    // The same build, but this label had been held back: its line is kept, and the room it needs is free.
    const held = new Map(before.edges)
    held.set(shown.id, { ...shown, labelHidden: true, labelWidth: 0, labelLines: 1 })
    const next = computeGeometry(board, positions, [], { ...before, edges: held })
    expect(next.edges.get(shown.id)!.path).toBe(shown.path)
    expect(next.edges.get(shown.id)!.labelHidden).toBeUndefined()
    expect(next.edges.get(shown.id)!.labelWidth).toBeGreaterThan(0)
  })

  it('stays held back, as the same object, when there is still no room', () => {
    const board = anatomyBoard()
    const laid = placeCards(board, { positions: {}, sizes: {} })
    // The agent and the board file it writes sit 60 px apart, away from the rest: no pill fits between them.
    const positions = {
      ...laid,
      agent: { ...laid.agent!, x: -2000, y: -2000 },
      'board-file': { ...laid['board-file']!, x: -2000 + laid.agent!.width + 60, y: -2000 },
    }
    const before = computeGeometry(board, positions)
    expect(before.edges.get('agent-writes-file')!.labelHidden).toBe(true)
    const next = computeGeometry(board, positions, [], before)
    expect(next.edges.get('agent-writes-file')).toBe(before.edges.get('agent-writes-file'))
    expect(next.edges.get('agent-writes-file')!.labelHidden).toBe(true)
  })
})

describe('the hue of a group area', () => {
  it('follows the place of the group on the board: seven groups get 1, 2, 3, 4, 1, 2, 3', () => {
    const board = structuredClone(anatomyBoard())
    board.groups = Array.from({ length: 7 }, (_, i) => ({ id: `g${i}`, label: `Group ${i}` }))
    board.components.forEach((c, i) => {
      c.group = `g${i % 7}`
    })
    const positions = placeCards(board, { positions: {}, sizes: {} })
    const geometry = computeGeometry(board, positions)
    expect(geometry.groups.map((g) => g.hue)).toEqual([1, 2, 3, 4, 1, 2, 3])
  })

  it('keeps the hue of a group that comes after an empty one', () => {
    const board = structuredClone(anatomyBoard())
    board.groups = [
      { id: 'empty', label: 'Empty' },
      { id: 'used', label: 'Used' },
    ]
    board.components.forEach((c) => {
      c.group = 'used'
    })
    const geometry = computeGeometry(board, placeCards(board, { positions: {}, sizes: {} }))
    expect(geometry.groups.map((g) => [g.id, g.hue])).toEqual([['used', 2]])
  })
})

// Task C6: a lit line takes the hue of the group it leads to.
describe('the ink of a lit line', () => {
  const iso = '2026-01-01T00:00:00.000Z'
  /** Seven groups; part A in the first, part B in the third. Line 1 runs A to B, line 2 runs C to A. */
  function litBoard() {
    const board = structuredClone(anatomyBoard())
    board.groups = Array.from({ length: 7 }, (_, i) => ({ id: `g${i}`, label: `Group ${i}` }))
    const [a, b, c] = board.components as [Board['components'][number], Board['components'][number], Board['components'][number]]
    for (const part of board.components) part.group = 'g0'
    b.group = 'g2'
    const [one, two] = board.relationships as [Board['relationships'][number], Board['relationships'][number]]
    one.from = a.id
    one.to = b.id
    two.from = c.id
    two.to = a.id
    return { board, a, b, c, one, two }
  }
  const draw = (
    board: Board,
    selection: Parameters<typeof assembleGraph>[3],
    options: { highlight?: ReadonlySet<string>; links?: Parameters<typeof assembleGraph>[5] } = {},
  ) => {
    const positions = placeCards(board, { positions: {}, sizes: {} })
    const geometry = computeGeometry(board, positions, options.links ?? [])
    const { edges } = assembleGraph(board, positions, geometry, selection, options.highlight, options.links ?? [], new Map(), new GraphCache())
    return new Map(edges.map((e) => [e.id, e]))
  }
  const litOf = (edge: { data?: unknown } | undefined) => (edge!.data as EdgeData).lit
  const markerOf = (edge: { markerEnd?: unknown } | undefined) => (edge!.markerEnd as { color: string }).color

  it('takes the hue of the part at the far end of a line of the selected part, and the arrowhead the same', () => {
    const { board, a, one } = litBoard()
    const edge = draw(board, { type: 'component', id: a.id }).get(one.id)
    expect(litOf(edge)).toBe('var(--group-line-3)')
    expect(markerOf(edge)).toBe('var(--group-line-3)')
  })

  it('takes the hue of the part a line comes from when the line runs into the selected part', () => {
    const { board, a, two } = litBoard()
    const edge = draw(board, { type: 'component', id: a.id }).get(two.id)
    expect(litOf(edge)).toBe('var(--group-line-1)')
    expect(markerOf(edge)).toBe('var(--group-line-1)')
  })

  it('takes the text color when the part at the other end has no group', () => {
    const { board, a, b, one } = litBoard()
    delete b.group
    const edge = draw(board, { type: 'component', id: a.id }).get(one.id)
    expect(litOf(edge)).toBe('var(--fg)')
    expect(markerOf(edge)).toBe('var(--fg)')
  })

  it('keeps the color of the user on a line the user reconnected to a new part, lit or not', () => {
    const { board, a, one } = litBoard()
    const rects: Record<string, Rect> = { ...placeCards(board, { positions: {}, sizes: {} }), 'part-abcdef': { x: -600, y: -400, width: 240, height: 112 } }
    const proposal = { id: 'part-abcdef', label: 'Cache', summary: '', x: -600, y: -400, width: 240, height: 112, createdAt: iso }
    const reconnect = { id: 'edit-abcdef', relationshipId: one.id, to: proposal.id, createdAt: iso }
    const geometry = computeGeometry(board, rects, [], undefined, [reconnect])
    const user = { proposals: [proposal], reconnects: [reconnect], marks: [] }
    const { edges } = assembleGraph(
      board,
      rects,
      geometry,
      { type: 'component', id: a.id },
      undefined,
      [],
      new Map(),
      new GraphCache(),
      undefined,
      undefined,
      user,
    )
    expect(litOf(edges.find((e) => e.id === one.id))).toBe('var(--yours-ink)')
  })

  it('takes the hue of the target for a selected connection', () => {
    const { board, one, two } = litBoard()
    expect(litOf(draw(board, { type: 'relationship', id: one.id }).get(one.id))).toBe('var(--group-line-3)')
    expect(litOf(draw(board, { type: 'relationship', id: two.id }).get(two.id))).toBe('var(--group-line-1)')
  })

  it('takes the path color on a step of a walkthrough, even with a part selected', () => {
    const { board, a, one, two } = litBoard()
    const edges = draw(board, { type: 'component', id: a.id }, { highlight: new Set([one.id]) })
    expect(litOf(edges.get(one.id))).toBe('var(--line-strong)')
    expect(markerOf(edges.get(one.id))).toBe('var(--line-strong)')
    // A line off the step still reads as the line of the selected part.
    expect(litOf(edges.get(two.id))).toBe('var(--group-line-1)')
  })

  it('leaves a line at rest in the ink of every line', () => {
    const { board, one } = litBoard()
    expect(markerOf(draw(board, undefined).get(one.id))).toBe('var(--line)')
  })

  it('keeps the arrowhead of a lit link of the user in the color of the user', () => {
    const { board, a, b } = litBoard()
    const link = { id: 'link-abcdef', from: a.id, to: b.id, label: '', createdAt: iso }
    const edge = draw(board, { type: 'component', id: a.id }, { links: [link] }).get('manual:link-abcdef')
    expect(markerOf(edge)).toBe('var(--yours-ink)')
  })

  it('gives a part in the fifth of seven groups the first hue', () => {
    const { board, a, b, one } = litBoard()
    b.group = 'g4'
    expect(litOf(draw(board, { type: 'component', id: a.id }).get(one.id))).toBe('var(--group-line-1)')
  })
})
