import { LIMITS } from '../board/schema.ts'
import { slugify } from '../board/suggest.ts'
import { nameFor } from './apply.ts'
import { idsOn, makeId } from './ids.ts'
import { shown } from './output.ts'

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
/** The valid ID closest to a text, or empty when nothing in it can be kept. */
const slugOf = (text: string) => slugify(text).slice(0, LIMITS.id).replace(/-+$/, '')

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
  const indexed = (list: List) => (Array.isArray(doc[list]) ? (doc[list] as unknown[]) : []).flatMap((entry, i) => (isObj(entry) ? [{ entry, path: `${list}[${i}].id` }] : []))

  // How many items of the whole board use each ID. IDs are shared by every list.
  const uses = new Map<string, number>()
  if (typeof doc.id === 'string') uses.set(doc.id, 1)
  for (const name of ['groups', 'components', 'relationships', 'items', 'scenarios']) {
    const list = doc[name]
    if (Array.isArray(list)) for (const entry of list) if (isObj(entry) && typeof entry.id === 'string') uses.set(entry.id, (uses.get(entry.id) ?? 0) + 1)
  }
  const taken = idsOn(doc)

  // 1. IDs of the wrong form. A new ID that another one already has, or that two of them would share, could join two
  //    things the board keeps apart, so neither is changed.
  const renames: { entry: Obj; path: string; was: string; id: string }[] = []
  for (const list of LISTS) {
    for (const { entry, path } of indexed(list)) {
      const was = entry.id
      if (typeof was !== 'string' || isBlank(was) || isValidId(was)) continue
      const id = slugOf(was)
      if (id === '') continue
      const count = uses.get(was) ?? 0
      if (count > 1) notes.set(path, `${shown(was, 80, true)} is the ID of ${count} items, so what refers to it is unclear. Change them by hand.`)
      else if (taken.has(id)) notes.set(path, `${shown(was, 80, true)} would become "${id}", which is already an ID. Change it by hand.`)
      else renames.push({ entry, path, was, id })
    }
  }
  const sharing = new Map<string, number>()
  for (const r of renames) sharing.set(r.id, (sharing.get(r.id) ?? 0) + 1)
  const changed = new Map<string, IdFix>()
  for (const r of renames) {
    if (sharing.get(r.id)! > 1) {
      notes.set(r.path, `${shown(r.was, 80, true)} and another ID would both become "${r.id}". Change them by hand.`)
      continue
    }
    r.entry.id = r.id
    taken.delete(r.was)
    taken.add(r.id)
    const fix: IdFix = { path: r.path, id: r.id, was: r.was, references: 0 }
    changed.set(r.was, fix)
    fixes.push(fix)
  }
  for (const ref of refs) {
    const value = ref.get()
    const fix = typeof value === 'string' ? changed.get(value) : undefined
    if (fix === undefined) continue
    ref.set(fix.id)
    fix.references!++
  }

  // 2. Missing IDs, made from the name: the label of a part, the ends of a connection. Two items with the same name
  //    are numbered in the order of the file, unless a reference names that ID and could mean either one.
  const named = new Set(refs.map((ref) => ref.get()).filter((value): value is string => typeof value === 'string'))
  for (const list of LISTS) {
    const pending: { entry: Obj; path: string; name: string; slug: string }[] = []
    for (const { entry, path } of indexed(list)) {
      if (!isBlank(entry.id)) continue
      const name = nameFor(list, entry)
      if (name === undefined) {
        notes.set(path, `This ${singular(list)} has no label to make an ID from. Add an "id".`)
        continue
      }
      const slug = slugOf(name)
      if (slug === '') {
        notes.set(path, `The label ${shown(name, 80, true)} has no letters or digits to make an ID from. Add an "id".`)
        continue
      }
      pending.push({ entry, path, name, slug })
    }
    const counts = new Map<string, number>()
    for (const p of pending) counts.set(p.slug, (counts.get(p.slug) ?? 0) + 1)
    for (const p of pending) {
      if (counts.get(p.slug)! > 1 && named.has(p.slug) && !taken.has(p.slug)) {
        notes.set(p.path, `Two ${singular(list)}s without an ID would both be "${p.slug}", and a reference names it. Add an "id" to each.`)
        continue
      }
      const id = makeId(p.name, taken)!
      p.entry.id = id
      taken.add(id)
      fixes.push({ path: p.path, id })
    }
  }

  fixes.sort((a, b) => order(a.path) - order(b.path))
  return { doc, fixes, notes }
}

/** The place of an ID path in the file: every part, then every connection. */
function order(path: string): number {
  const match = /^(\w+)\[(\d+)\]/.exec(path)!
  return (match[1] === 'components' ? 0 : 1_000_000) + Number(match[2])
}
