import { LIMITS } from '../board/schema.ts'
import { nameFor } from './apply.ts'
import { canNumber, makeId, slugFor } from './ids.ts'
import { shown } from './output.ts'
import { must } from '../util/must.ts'

// The ID repairs of `fmt --fix`, the ones that cannot change what a board means:
// - a part or connection with no ID gets one made from its name, the way `apply` and `anatomy id` make one;
// - a part or connection ID of the wrong form, such as "Fraud Check", becomes a valid one, and every reference to it
//   follows.
// When a repair could mean two things, it is not made, and a note says why. The board is data: this reads and copies
// its values and runs nothing from them.

type Obj = Record<string, unknown>

const isObj = (value: unknown): value is Obj => value !== null && typeof value === 'object' && !Array.isArray(value)

/** The lists whose IDs this repairs, in the order of the file. */
const LISTS = ['components', 'relationships'] as const
type List = (typeof LISTS)[number]

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const isValidId = (value: string) => value.length <= LIMITS.id && ID.test(value)
/** An ID that names nothing: absent, null, or only spaces. */
const isBlank = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

export interface IdFix {
  /** Where the ID is, for example `components[6].id`. */
  path: string
  id: string
  /** The ID of the wrong form it replaced. Absent when there was none. */
  was?: string
  /** How many references to `was` now name `id`. */
  references?: number
}

export interface FixResult {
  /** A copy of the board with the repairs. The input is never changed. */
  doc: Obj
  /** In the order of the file. */
  fixes: IdFix[]
  /** Why an ID was not repaired, by the path of the ID. */
  notes: Map<string, string>
}

/** Every place a part or connection ID is named, as a reader and a writer of one value. */
interface Ref {
  get(): unknown
  set(value: string): void
}

/** Copies the arrays and objects that hold references, so the repairs never change the input, and lists the references. */
function copyReferences(doc: Obj): Ref[] {
  const refs: Ref[] = []
  const field = (owner: Obj, key: string) => {
    if (Object.hasOwn(owner, key)) refs.push({ get: () => owner[key], set: (value) => (owner[key] = value) })
  }
  const entries = (list: unknown[]) => {
    list.forEach((_, i) => refs.push({ get: () => list[i], set: (value) => (list[i] = value) }))
  }
  const copyList = (owner: Obj, key: string, each: (entry: Obj) => void) => {
    const list = owner[key]
    if (!Array.isArray(list)) return
    owner[key] = list.map((entry) => {
      if (!isObj(entry)) return entry
      const copy = { ...entry }
      each(copy)
      return copy
    })
  }
  const copyArray = (owner: Obj, key: string) => {
    const list = owner[key]
    if (!Array.isArray(list)) return
    const copy = [...list]
    owner[key] = copy
    entries(copy)
  }
  copyList(doc, 'components', () => {})
  copyList(doc, 'relationships', (r) => {
    field(r, 'from')
    field(r, 'to')
  })
  copyList(doc, 'items', (item) => field(item, 'about'))
  copyList(doc, 'scenarios', (scenario) => copyList(scenario, 'steps', (step) => copyArray(step, 'highlight')))
  if (isObj(doc.responses)) {
    const responses = { ...doc.responses }
    doc.responses = responses
    copyList(responses, 'items', (answer) => copyArray(answer, 'changed'))
  }
  return refs
}

const singular = (list: List) => (list === 'components' ? 'part' : 'connection')

export function fixIds(input: Obj): FixResult {
  // Object spread defines own properties, so a "__proto__" key stays data.
  const doc: Obj = { ...input }
  const refs = copyReferences(doc)
  const fixes: IdFix[] = []
  const notes = new Map<string, string>()
  const indexed = (list: List) =>
    (Array.isArray(doc[list]) ? (doc[list] as unknown[]) : []).flatMap((entry, i) => (isObj(entry) ? [{ entry, path: `${list}[${i}].id` }] : []))

  // How many items of the whole board use each ID. IDs are shared by every list.
  const uses = new Map<string, number>()
  if (typeof doc.id === 'string') uses.set(doc.id, 1)
  for (const name of ['groups', 'components', 'relationships', 'items', 'scenarios']) {
    const list = doc[name]
    if (Array.isArray(list)) for (const entry of list) if (isObj(entry) && typeof entry.id === 'string') uses.set(entry.id, (uses.get(entry.id) ?? 0) + 1)
  }
  const before = new Set(uses.keys())
  // A reference to an ID that nothing has will point to whatever a repair gives that ID.
  const dangling = new Set(refs.map((ref) => ref.get()).filter((value): value is string => typeof value === 'string' && !before.has(value)))

  // 1. IDs of the wrong form. A new ID that another one already has, or that two of them would share, could join two
  //    things the board keeps apart, so neither is changed.
  const renames: Claim[] = []
  for (const list of LISTS) {
    for (const { entry, path } of indexed(list)) {
      const was = entry.id
      if (typeof was !== 'string' || isBlank(was) || isValidId(was)) continue
      const slug = slugFor(was)
      if (slug === '') continue
      const count = uses.get(was) ?? 0
      if (count > 1) notes.set(path, `${shown(was, 80, true)} is the ID of ${count} items, so what refers to it is unclear. Change them by hand.`)
      else if (before.has(slug)) notes.set(path, `${shown(was, 80, true)} would become "${slug}", which is already an ID. Change it by hand.`)
      else renames.push({ entry, path, slug, was, name: was })
    }
  }
  const sharing = new Map<string, number>()
  for (const r of renames) sharing.set(r.slug, (sharing.get(r.slug) ?? 0) + 1)
  for (const r of renames)
    if (must(sharing.get(r.slug)) > 1) notes.set(r.path, `${shown(must(r.was), 80, true)} and another ID would both become "${r.slug}". Change them by hand.`)

  // 2. Missing IDs, made from the name: the label of a part, the ends of a connection, as they are once corrected.
  const corrected = new Map(renames.filter((r) => !notes.has(r.path)).map((r) => [must(r.was), r.slug]))
  const end = (value: unknown) => (typeof value === 'string' ? (corrected.get(value) ?? value) : value)
  const adds: Claim[] = []
  for (const list of LISTS) {
    for (const { entry, path } of indexed(list)) {
      if (!isBlank(entry.id)) continue
      const name = nameFor(list, list === 'relationships' ? { ...entry, from: end(entry.from), to: end(entry.to) } : entry)
      if (name === undefined) {
        notes.set(path, `This ${singular(list)} has no label to make an ID from. Add an "id".`)
        continue
      }
      const slug = slugFor(name)
      if (slug === '') {
        notes.set(path, `The label ${shown(name, 80, true)} has no letters or digits to make an ID from. Add an "id".`)
        continue
      }
      adds.push({ entry, path, slug, name })
    }
  }

  // 3. When two repairs could give the ID a reference names, which one it means is unclear, so neither is made.
  const claims = [...renames, ...adds].filter((c) => !notes.has(c.path))
  for (const [id, claimants] of contested(claims, dangling, before)) {
    for (const c of claimants)
      if (!notes.has(c.path))
        notes.set(c.path, `A reference names "${id}", and ${claimants.length} items without a valid ID could get it. Set their IDs by hand.`)
  }

  const taken = new Set(before)
  const changed = new Map<string, IdFix>()
  for (const r of renames) {
    if (notes.has(r.path)) continue
    r.entry.id = r.slug
    taken.delete(must(r.was))
    taken.add(r.slug)
    const fix: IdFix = { path: r.path, id: r.slug, was: must(r.was), references: 0 }
    changed.set(must(r.was), fix)
    fixes.push(fix)
  }
  for (const ref of refs) {
    const value = ref.get()
    const fix = typeof value === 'string' ? changed.get(value) : undefined
    if (fix === undefined) continue
    ref.set(fix.id)
    fix.references = must(fix.references) + 1
  }
  // Each new ID is its name when that is free, so "Worker 2" gets "worker-2" before another "Worker" is numbered.
  // Items with the same name are then numbered in the order of the file.
  const numbered: Claim[] = []
  const add = (a: Claim, id: string) => {
    a.entry.id = id
    taken.add(id)
    fixes.push({ path: a.path, id })
  }
  for (const a of adds) {
    if (notes.has(a.path)) continue
    if (taken.has(a.slug)) numbered.push(a)
    else add(a, a.slug)
  }
  for (const a of numbered) add(a, must(makeId(a.name, taken)))

  fixes.sort((a, b) => order(a.path) - order(b.path))
  return { doc, fixes, notes }
}

/** A repair that gives an item an ID: `slug`, or for a missing ID a numbered one when `slug` is taken. */
interface Claim {
  entry: Obj
  path: string
  /** The ID it gives when that is free. */
  slug: string
  /** The text the ID is made from. */
  name: string
  /** The ID of the wrong form it replaces. Absent for a missing ID. */
  was?: string
}

/** The IDs that references name and nothing has, that more than one repair could give, with those repairs. */
function contested(claims: readonly Claim[], dangling: ReadonlySet<string>, before: ReadonlySet<string>): Map<string, Claim[]> {
  const push = (map: Map<string, Claim[]>, key: string, item: Claim) => {
    const list = map.get(key)
    if (list === undefined) map.set(key, [item])
    else list.push(item)
  }
  const bySlug = new Map<string, Claim[]>()
  for (const c of claims) push(bySlug, c.slug, c)
  // A missing ID is numbered when its slug is taken, or when another repair wants the same slug. A number at the end of
  // a slug is replaced, and a long one is cut, so the key is the start of the slug without its number.
  const stem = (id: string) => id.replace(/-\d+$/, '').slice(0, 40)
  const byStem = new Map<string, Claim[]>()
  for (const c of claims) {
    if (c.was !== undefined || (!before.has(c.slug) && must(bySlug.get(c.slug)).length < 2)) continue
    push(byStem, stem(c.slug), c)
  }
  const found = new Map<string, Claim[]>()
  for (const id of dangling) {
    const claimants = new Set(bySlug.get(id))
    for (const c of byStem.get(stem(id)) ?? []) if (canNumber(c.slug, id)) claimants.add(c)
    if (claimants.size > 1) found.set(id, [...claimants])
  }
  return found
}

/** The place of an ID path in the file: every part, then every connection. */
function order(path: string): number {
  const match = must(/^(\w+)\[(\d+)\]/.exec(path))
  return (match[1] === 'components' ? 0 : 1_000_000) + Number(match[2])
}
