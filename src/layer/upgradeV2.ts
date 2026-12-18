import type { Board } from '../board/schema'
import { placeCards } from '../layout/cards'
import { center, inflate, lengthOf, pointAlong, type Point, type Rect } from '../layout/geometry'
import { fingerprintTarget, fingerprintValue } from './fingerprint'
import { emptyLayer, LAYER_LIMITS, type ArchiveEntry, type Layer, type Mark, type Note, type Target, type UserItem } from './model'
import type { LayerV2, OldArrowEnd, OldItem, OldMark, OldProposal, OldReconnect } from './v2'

/**
 * A layer of version 2 as one of the current version, which holds pen and circle marks, and notes. Rectangles and arrows are
 * drawn again with the pen, at the same place. Everything else becomes a note with the same words, under the ID it had, so
 * what was sent to the agent and what it answered still names it. A moved connection end becomes a note on that connection,
 * which says where the end was to go. Pure: two reads of one file give the same layer.
 */

/** What an upgrade changed, for the page to tell. */
export interface Upgrade {
  /** Texts, sticky notes, links, new parts, and moved connection ends that are notes now. */
  notes: number
  /** Rectangles and arrows that are pen drawings now. */
  drawings: number
  /** Things whose words did not all fit in the layer. They stay in the copy of the old file. */
  left: number
}

/** The line of each connection as the map draws it, by connection ID. */
type ConnectionLines = (board: Board, rects: Readonly<Record<string, Rect>>) => ReadonlyMap<string, readonly Point[]>

let connectionLines: ConnectionLines | undefined

/**
 * An arrow that ended on a connection ends on the line the map draws for it. The router is above this module, so the app hands
 * it over once. Without it the line runs straight between the two parts.
 */
export function provideConnectionLines(lines: ConnectionLines | undefined): void {
  connectionLines = lines
}

/** How close a text or a sticky note must come to a part to be about it. */
const NEAR = 16

const round = (p: Point): Point => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })

/** Where a line from the middle of `rect` toward `toward` leaves it. The middle when `toward` is inside. */
function rectExit(rect: Rect, toward: Point): Point {
  const c = center(rect)
  const dx = toward.x - c.x
  const dy = toward.y - c.y
  const sx = dx === 0 ? Infinity : rect.width / 2 / Math.abs(dx)
  const sy = dy === 0 ? Infinity : rect.height / 2 / Math.abs(dy)
  const s = Math.min(sx, sy)
  if (!Number.isFinite(s) || s >= 1) return c
  return { x: c.x + dx * s, y: c.y + dy * s }
}

/** How often a corner of a path is repeated, so the smoothing of the pen does not round it off. */
const CORNER = 3

/** Points along a path as the pen would have taken them: close together, within the limit of a stroke. */
function penPoints(path: readonly Point[]): Point[] {
  const step = Math.max(3, lengthOf(path) / (LAYER_LIMITS.strokePoints - path.length * (CORNER + 1)))
  const out: Point[] = []
  path.forEach((p, i) => {
    for (let n = 0; n < CORNER; n++) out.push(round(p))
    const q = path[i + 1]
    if (!q) return
    const span = Math.hypot(q.x - p.x, q.y - p.y)
    for (let walked = step; walked < span; walked += step) out.push(round({ x: p.x + ((q.x - p.x) * walked) / span, y: p.y + ((q.y - p.y) * walked) / span }))
  })
  return out
}

/** The outline of a rectangle with its rounded corners, closed. */
function rectPath({ x, y, width, height }: Rect): Point[] {
  const r = Math.min(6, width / 2, height / 2)
  const corner = (cx: number, cy: number, from: number) =>
    [0, 1, 2, 3, 4].map((i) => ({ x: cx + r * Math.cos(from + (i * Math.PI) / 8), y: cy + r * Math.sin(from + (i * Math.PI) / 8) }))
  const path = [
    ...corner(x + width - r, y + r, -Math.PI / 2),
    ...corner(x + width - r, y + height - r, 0),
    ...corner(x + r, y + height - r, Math.PI / 2),
    ...corner(x + r, y + r, Math.PI),
  ]
  return [...path, path[0] as Point]
}

/** An arrow from `a` to `b` in one line: the shaft, then both sides of the head, as large as the head that was drawn. */
function arrowPath(a: Point, b: Point): Point[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const u = length === 0 ? { x: 1, y: 0 } : { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
  const tip = { x: b.x + u.x, y: b.y + u.y }
  const barb = (side: number) => ({ x: tip.x - u.x * 8 - u.y * 4 * side, y: tip.y - u.y * 8 + u.x * 4 * side })
  return [a, tip, barb(1), tip, barb(-1)]
}

/** Words cut into pieces that each fit in one note, at a space where there is one. */
function pieces(words: string): string[] {
  const out: string[] = []
  let rest = words.trim()
  while (rest.length > LAYER_LIMITS.noteText) {
    const space = Math.max(rest.lastIndexOf(' ', LAYER_LIMITS.noteText), rest.lastIndexOf('\n', LAYER_LIMITS.noteText))
    const at = space > 0 ? space : LAYER_LIMITS.noteText
    out.push(rest.slice(0, at).trimEnd())
    rest = rest.slice(at).trimStart()
  }
  return [...out, rest]
}

/** The ID of the second and later notes of words that did not fit in one. */
function nextId(id: string, n: number): string {
  const [prefix, suffix = ''] = id.split('-')
  return `${prefix}-${suffix.slice(0, 30)}x${n}`
}

const joined = (separator: string, ...words: (string | undefined)[]) => words.filter(Boolean).join(separator)

/** What the old layer and its board say about the parts, for the words and the places of the new items. */
function reading(old: LayerV2, board: Board | undefined) {
  const proposals = new Map<string, OldProposal>(
    [...old.archive.flatMap((e) => (e.type === 'proposal' ? [e.item] : [])), ...old.proposals].map((p) => [p.id, p]),
  )
  const links = [...old.links, ...old.archive.flatMap((e) => (e.type === 'link' ? [e.item] : []))]
  const components = new Map((board?.components ?? []).map((c) => [c.id, c]))
  const rects: Record<string, Rect> = { ...old.placed, ...(board ? placeCards(board, old) : {}) }
  if (!board) for (const [id, p] of Object.entries(old.positions)) if (rects[id]) rects[id] = { ...rects[id], ...p }
  for (const p of proposals.values()) rects[p.id] = { x: p.x, y: p.y, width: p.width, height: p.height }

  /** A part that left the board may still be on the one the user last reviewed. */
  const name = (id: string) => proposals.get(id)?.label ?? components.get(id)?.label ?? old.reviewed?.components.find((c) => c.id === id)?.label ?? id
  const target = (to: Target): { target: Target; targetFingerprint: string } => ({
    target: to,
    targetFingerprint: (board && fingerprintTarget(board, to)) ?? 'gone',
  })
  /** A note about a part of the board stays on it. The first of these IDs that is one, else the board. */
  const onPart = (...ids: string[]) => {
    const id = ids.find((x) => !proposals.has(x))
    return target(id === undefined ? { type: 'board' } : { type: 'component', id })
  }
  /** Where what was said about a part the user added goes: a part of the board it was linked to, else the board. */
  const home = (part: OldProposal) => onPart(...links.flatMap((l) => (l.from === part.id ? [l.to] : l.to === part.id ? [l.from] : [])))

  /** The part that a box lies on or touches most: one of the board, or one the user added. */
  const under = (box: Rect): string | undefined => {
    const reach = inflate(box, NEAR)
    let best: { id: string; area: number } | undefined
    for (const id of [...components.keys(), ...old.proposals.map((p) => p.id)]) {
      const r = rects[id]
      if (!r) continue
      const width = Math.min(reach.x + reach.width, r.x + r.width) - Math.max(reach.x, r.x)
      const height = Math.min(reach.y + reach.height, r.y + r.height) - Math.max(reach.y, r.y)
      if (width > 0 && height > 0 && (!best || width * height > best.area)) best = { id, area: width * height }
    }
    return best?.id
  }

  /** The board as the map drew it: each connection between the ends the user had moved it to. */
  const drawn = board && {
    ...board,
    relationships: board.relationships.map((r) => {
      const moved = old.reconnects.find((x) => x.relationshipId === r.id)
      const from = moved?.from ?? r.from
      const to = moved?.to ?? r.to
      return from !== to && rects[from] && rects[to] ? { ...r, from, to } : r
    }),
  }

  let lines: ReadonlyMap<string, readonly Point[]> | undefined
  const straight = (): ReadonlyMap<string, readonly Point[]> =>
    new Map(
      (drawn?.relationships ?? []).flatMap((r) => {
        const from = rects[r.from]
        const to = rects[r.to]
        return from && to ? [[r.id, [rectExit(from, center(to)), rectExit(to, center(from))]] as const] : []
      }),
    )
  /** Where an arrow end is, before it is cut back to the edge of its part. Undefined when what it was on is gone. */
  const rough = (end: OldArrowEnd): Point | undefined => {
    if (end.type === 'point') return { x: end.x, y: end.y }
    if (end.type === 'part') return rects[end.id] && center(rects[end.id] as Rect)
    lines ??= (drawn && connectionLines?.(drawn, rects)) ?? straight()
    return pointAlong(lines.get(end.id) ?? [], end.t ?? 0.5)
  }
  /** The two ends of an arrow as it was drawn: an end on a part stopped at its edge. */
  const ends = (from: OldArrowEnd, to: OldArrowEnd): [Point, Point] | undefined => {
    const a = rough(from)
    const b = rough(to)
    if (!a || !b) return undefined
    const cut = (end: OldArrowEnd, at: Point, other: Point) => (end.type === 'part' && rects[end.id] ? rectExit(rects[end.id] as Rect, other) : at)
    return [cut(from, a, b), cut(to, b, a)]
  }

  /** What an arrow pointed at, in words. An end in empty space says nothing. */
  const pointed = (end: OldArrowEnd): string | undefined => {
    if (end.type === 'point') return undefined
    if (end.type === 'part') return name(end.id)
    const r = board?.relationships.find((x) => x.id === end.id)
    return r ? `the connection from ${name(r.from)} to ${name(r.to)}` : end.id
  }
  const arrowWords = (from: OldArrowEnd, to: OldArrowEnd): string | undefined => {
    const [a, b] = [pointed(from), pointed(to)]
    if (a === undefined && b === undefined) return undefined
    return `${joined(' ', 'Arrow', a && `from ${a}`, b && `to ${b}`)}.`
  }

  /**
   * What a moved end asked for, in words. The old end is the one of this board, or of the one last reviewed when this board
   * has already moved it there. It is left out when neither says another part.
   */
  const moveWords = ({ relationshipId, from, to }: OldReconnect): string => {
    const span = (end: 'from' | 'to', part: string) => {
      const before = [board, old.reviewed].map((b) => b?.relationships.find((r) => r.id === relationshipId)?.[end]).find((p) => p !== undefined && p !== part)
      return joined(' ', before && `from ${name(before)}`, `to ${name(part)}`)
    }
    const start = from && `the start of this connection ${span('from', from)}`
    const finish = to && `${from ? 'its end' : 'the end of this connection'} ${span('to', to)}`
    return `Move ${joined(', and ', start, finish)}.`
  }

  return { board, proposals, name, target, onPart, home, under, ends, arrowWords, moveWords }
}
type Reading = ReturnType<typeof reading>

function notes(
  from: { id: string; createdAt: string; updatedAt?: string },
  words: string,
  on: { target: Target; targetFingerprint: string },
  kind: Note['kind'] = 'note',
): UserItem[] {
  const { id, createdAt, updatedAt = createdAt } = from
  return pieces(words).map((text, i) => ({
    type: 'note',
    item: { id: i === 0 ? id : nextId(id, i + 1), kind, text, ...on, createdAt, updatedAt },
  }))
}

/** What one mark is now. Nothing for a text or a sticky note with no words at all. */
function ofMark(mark: OldMark, read: Reading): UserItem[] {
  if (mark.kind === 'stroke' || mark.kind === 'ellipse') return [{ type: 'mark', item: mark }]
  const board = read.target({ type: 'board' })
  const stroke = (path: Point[], note: string | undefined): UserItem => ({
    type: 'mark',
    item: { id: mark.id, createdAt: mark.createdAt, ...(note ? { note } : {}), kind: 'stroke', points: penPoints(path) },
  })
  if (mark.kind === 'rect') return [stroke(rectPath(mark), mark.note)]
  if (mark.kind === 'arrow') {
    const meaning = read.arrowWords(mark.from, mark.to)
    const words = joined('\n', mark.note, meaning)
    const ends = read.ends(mark.from, mark.to)
    // An arrow to something gone was not on the map, so there is nowhere to draw it. Its words stay.
    if (!ends) return notes(mark, words || 'Arrow to something that is gone.', board)
    const path = arrowPath(...ends)
    if (words.length <= LAYER_LIMITS.noteText) return [stroke(path, words)]
    return [stroke(path, mark.note), ...notes({ ...mark, id: nextId(mark.id, 2) }, meaning ?? '', board)]
  }
  const words = joined('\n\n', mark.text, mark.note)
  if (!words) return []
  const part = read.under(mark)
  const own = part === undefined ? undefined : read.proposals.get(part)
  if (own) return notes(mark, `On the part I added, ${own.label}: ${words}`, read.home(own))
  return notes(mark, words, part === undefined ? board : read.onPart(part))
}

/** What one item of a version 2 layer is now. The first of the result keeps its ID. */
function convert(old: OldItem, read: Reading): UserItem[] {
  switch (old.type) {
    case 'note': {
      const { item } = old
      const own = item.target.type === 'component' ? read.proposals.get(item.target.id) : undefined
      return own ? notes(item, `On the part I added, ${own.label}: ${item.text}`, read.home(own), item.kind) : [old]
    }
    case 'link': {
      const { item } = old
      const words = joined(', ', `Link I added: ${read.name(item.from)} to ${read.name(item.to)}`, item.label)
      return notes(item, words, read.onPart(item.from, item.to))
    }
    case 'proposal': {
      const { item } = old
      return notes(item, joined(' ', `Part I added: ${item.label}.`, item.summary), read.home(item))
    }
    case 'reconnect': {
      const { item } = old
      return notes(item, read.moveWords(item), read.target({ type: 'relationship', id: item.relationshipId }))
    }
    case 'mark':
      return ofMark(old.item, read)
  }
}

export function upgradeV2(old: LayerV2, board?: Board): { layer: Layer; upgraded: Upgrade } {
  const read = reading(old, board?.id === old.boardId ? board : undefined)
  const items: OldItem[] = [
    ...old.notes.map((item) => ({ type: 'note' as const, item })),
    ...old.links.map((item) => ({ type: 'link' as const, item })),
    ...old.marks.map((item) => ({ type: 'mark' as const, item })),
    ...old.proposals.map((item) => ({ type: 'proposal' as const, item })),
    ...old.reconnects.map((item) => ({ type: 'reconnect' as const, item })),
  ]

  const layer: Layer = {
    ...emptyLayer(old.boardId),
    positions: old.positions,
    sizes: old.sizes,
    ...(old.placed ? { placed: old.placed } : {}),
    answers: old.answers,
    kept: old.kept,
    ...(old.reviewed ? { reviewed: old.reviewed } : {}),
    ...(old.laidOut === undefined ? {} : { laidOut: old.laidOut }),
  }
  /** The notes made of other things. They come after the user's own notes, which are never the ones that do not fit. */
  const made: { owner: string; note: Note }[] = []
  const changed: { id: string; type: UserItem['type'] }[] = []
  for (const entry of items) {
    const out = convert(entry, read)
    const [first] = out
    if (first && first.item !== entry.item && entry.type !== 'note') changed.push({ id: entry.item.id, type: first.type })
    out.forEach((next, i) => {
      if (next.type === 'mark') layer.marks.push(next.item as Mark)
      else if (entry.type === 'note' && i === 0) layer.notes.push(next.item)
      else made.push({ owner: entry.item.id, note: next.item })
    })
  }
  const room = Math.max(0, LAYER_LIMITS.notes - layer.notes.length)
  layer.notes.push(...made.slice(0, room).map((m) => m.note))
  const left = new Set(made.slice(room).map((m) => m.owner))

  const archive: ArchiveEntry[] = []
  const later: { owner: string; entry: ArchiveEntry }[] = []
  for (const entry of old.archive) {
    const { response, archivedAt, ...item } = entry
    const out = convert(item as OldItem, read)
    // An archived item stays, also when it says nothing, so its answer can still be read.
    const shown = out.length > 0 ? out : notes(entry.item, 'Empty sticky note', read.target({ type: 'board' }))
    shown.forEach((next, i) => {
      const made = { ...next, response, archivedAt } as ArchiveEntry
      if (i === 0) archive.push(made)
      else later.push({ owner: entry.item.id, entry: made })
    })
  }
  const space = Math.max(0, LAYER_LIMITS.archive - archive.length)
  layer.archive = [...archive, ...later.slice(0, space).map((l) => l.entry)]
  for (const { owner } of later.slice(space)) left.add(owner)

  if (old.sent) {
    const now = new Map([...layer.notes, ...layer.marks].map((item) => [item.id, item]))
    const before = new Map(items.map(({ item }) => [item.id, fingerprintValue(item)]))
    layer.sent = {
      ...old.sent,
      // What did not fit was not deleted by the user, so the next send must not say that it was.
      items: old.sent.items.flatMap((s) => {
        const item = now.get(s.id)
        if (!item) return left.has(s.id) ? [] : [s]
        return [s.fingerprint === before.get(s.id) ? { id: s.id, fingerprint: fingerprintValue(item) } : s]
      }),
    }
  }

  const kept = new Set(layer.notes.map((n) => n.id))
  return {
    layer,
    upgraded: {
      notes: changed.filter((c) => c.type === 'note' && kept.has(c.id)).length,
      drawings: changed.filter((c) => c.type === 'mark').length,
      left: left.size,
    },
  }
}
