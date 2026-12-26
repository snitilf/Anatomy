import type { Board, BoardPart, BoardConnection } from '../board/schema'
import type { ArrowEnd, Target, UserItem } from './model'
import { currentTargetOf } from './steps'

/** JSON with sorted keys and no undefined values, so equal data gives equal text. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonical(v))).join(',')}]`
  const record = value as Record<string, unknown>
  const parts: string[] = []
  for (const key of Object.keys(record).sort()) {
    const v = record[key]
    if (v === undefined) continue
    parts.push(`${JSON.stringify(key)}:${canonical(v)}`)
  }
  return `{${parts.join(',')}}`
}

/** cyrb53: a 53-bit string hash. Not cryptographic; used only to notice changes. */
function cyrb53(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const value = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return value.toString(16).padStart(14, '0')
}

export function fingerprintComponent(c: BoardPart): string {
  return cyrb53(
    canonical({
      label: c.label,
      summary: c.summary,
      explanation: c.explanation,
      group: c.group,
      inputs: c.inputs,
      outputs: c.outputs,
      source: c.source,
    }),
  )
}

export function fingerprintRelationship(r: BoardConnection): string {
  return cyrb53(
    canonical({
      from: r.from,
      to: r.to,
      kind: r.kind,
      label: r.label,
      explanation: r.explanation,
      source: r.source,
    }),
  )
}

export function fingerprintBoard(b: Board): string {
  return cyrb53(canonical({ title: b.title, goal: b.goal, scope: b.scope }))
}

/** A step is its caption and what it lights. Its place may change. */
const fingerprintStep = (step: { caption: string; highlight: readonly string[] }) =>
  cyrb53(canonical({ caption: step.caption, highlight: [...step.highlight].sort() }))

/** What a group is: its name, what it says it is, and which parts are in it, in whatever order the board lists them. */
export function groupSays(board: Board, id: string) {
  const g = board.groups.find((x) => x.id === id)
  if (!g) return undefined
  const parts = board.components.filter((c) => c.group === id).map((c) => c.id)
  return { label: g.label, description: g.description, parts: parts.sort() }
}

/** The current fingerprint of a target, or undefined when the target is not in the board. */
export function fingerprintTarget(board: Board, target: Target): string | undefined {
  switch (target.type) {
    case 'board':
      return fingerprintBoard(board)
    case 'group': {
      const group = groupSays(board, target.id)
      return group ? cyrb53(canonical(group)) : undefined
    }
    case 'component': {
      const c = board.components.find((x) => x.id === target.id)
      return c ? fingerprintComponent(c) : undefined
    }
    case 'relationship': {
      const r = board.relationships.find((x) => x.id === target.id)
      return r ? fingerprintRelationship(r) : undefined
    }
    case 'step': {
      const step = currentTargetOf(board, target)
      return step ? fingerprintStep(step) : undefined
    }
  }
}

/** The fingerprint of any JSON value, such as one of the user's items. */
export function fingerprintValue(value: unknown): string {
  return cyrb53(canonical(value))
}

/**
 * The fingerprint of one of the user's items, which says whether it changed since it was sent. An arrow that sticks to a part says
 * the same wherever the part goes.
 */
export function fingerprintItem(item: UserItem['item']): string {
  if (!('kind' in item) || item.kind !== 'arrow') return fingerprintValue(item)
  const said = ({ x, y, on }: ArrowEnd) => (on ? { type: on.type, id: on.id } : { x, y })
  return fingerprintValue({ ...item, from: said(item.from), to: said(item.to) })
}

/** Names the board that a layer's places were made for: the revision, and a hash of the parts with their groups and the connections' ends. */
export function layoutStamp(b: Board): string {
  return `${b.revision}.${cyrb53(canonical([b.components.map((c) => [c.id, c.group]), b.relationships.map((r) => [r.id, r.from, r.to])]))}`
}
