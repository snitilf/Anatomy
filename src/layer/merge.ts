import { LAYER_LIMITS, userItemsOf, type ArchiveEntry, type Layer, type UserItem } from './model'

/**
 * Merges two versions of one layer that started from the same version, such as the layers of two windows on one folder.
 * An item that either side wrote stays. Where both sides wrote something different in the same place, mine stays, and the
 * result says that it does not hold all of theirs, so the caller can keep a copy of theirs.
 */

/** `keepsTheirs` is false when something theirs wrote is not in the merged layer. */
export type MergeResult = { ok: true; layer: Layer; keepsTheirs: boolean } | { ok: false; reason: 'board' | 'limit' }

/** True for equal data. The order of keys does not count, and a field set to undefined is a missing field, as in JSON. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]))
  }
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>]
  const own = (record: Record<string, unknown>, key: string) => (Object.hasOwn(record, key) ? record[key] : undefined)
  return (
    Object.keys(left).every((key) => same(left[key], own(right, key))) &&
    Object.keys(right).every((key) => right[key] === undefined || own(left, key) !== undefined)
  )
}

/** How two values of one kind compare. */
interface Kind<T> {
  /** The ID that the values of a list are matched by. */
  id: (value: T) => string
  /** True when two values that are not the same say the same anyway. */
  alike: (a: T, b: T) => boolean
  /** Which of two alike values stays. */
  either: (a: T, b: T) => T
}

/** Values that are alike only when they are the same. */
const exact = { alike: same, either: <T>(a: T) => a }
const byId = { ...exact, id: (x: { id: string }) => x.id }
const bySelf = { ...exact, id: (x: string) => x }

/** The time an entry was archived at says nothing about the item, so two entries that differ only there are alike. */
const archiveKind: Kind<ArchiveEntry> = {
  id: (e) => `${e.type} ${e.item.id}`,
  alike: (a, b) => same({ ...a, archivedAt: undefined }, { ...b, archivedAt: undefined }),
  either: (a, b) => (Date.parse(b.archivedAt) < Date.parse(a.archivedAt) ? b : a),
}

/** Merges one value three ways. Undefined is a value that is not there. */
function mergeValue<T>(
  base: T | undefined,
  mine: T | undefined,
  theirs: T | undefined,
  kind: Pick<Kind<T>, 'alike' | 'either'>,
): { value: T | undefined; keepsTheirs: boolean } {
  const kept = (value: T | undefined) => ({ value, keepsTheirs: true })
  const changed = (value: T) => base === undefined || !kind.alike(value, base)
  if (same(mine, base)) return kept(theirs)
  if (same(theirs, base)) return kept(mine)
  if (mine === undefined) return kept(theirs !== undefined && changed(theirs) ? theirs : undefined)
  if (theirs === undefined) return kept(changed(mine) ? mine : undefined)
  if (kind.alike(mine, theirs)) return kept(kind.either(mine, theirs))
  if (!changed(mine)) return kept(theirs)
  return { value: mine, keepsTheirs: !changed(theirs) }
}

/** Merges values by key. The order is that of mine, or of theirs when mine did not change anything, then what the other side added. */
function mergeMaps<T>(
  base: ReadonlyMap<string, T>,
  mine: ReadonlyMap<string, T>,
  theirs: ReadonlyMap<string, T>,
  kind: Pick<Kind<T>, 'alike' | 'either'>,
): { entries: [string, T][]; keepsTheirs: boolean } {
  const [first, second] = same([...mine], [...base]) ? [theirs, mine] : [mine, theirs]
  const entries: [string, T][] = []
  let keepsTheirs = true
  for (const key of new Set([...first.keys(), ...second.keys()])) {
    const merged = mergeValue(base.get(key), mine.get(key), theirs.get(key), kind)
    if (merged.value !== undefined) entries.push([key, merged.value])
    if (!merged.keepsTheirs) keepsTheirs = false
  }
  return { entries, keepsTheirs }
}

/** A list by ID. A second value with the same ID gets a key of its own, so no value is dropped. */
function keyed<T>(list: readonly T[], id: (value: T) => string): Map<string, T> {
  const out = new Map<string, T>()
  const seen = new Map<string, number>()
  for (const value of list) {
    const n = seen.get(id(value)) ?? 0
    seen.set(id(value), n + 1)
    out.set(`${n} ${id(value)}`, value)
  }
  return out
}

function mergeList<T>(base: readonly T[], mine: readonly T[], theirs: readonly T[], kind: NoInfer<Kind<T>>): { list: T[]; keepsTheirs: boolean } {
  const { entries, keepsTheirs } = mergeMaps(keyed(base, kind.id), keyed(mine, kind.id), keyed(theirs, kind.id), kind)
  return { list: entries.map(([, value]) => value), keepsTheirs }
}

/**
 * Where the user put cards and how large they made them, by card. What the user did is work, so a place or a size of theirs that
 * loses to a different one of mine is reported, as a note is.
 */
function mergeLayout<T>(base: Record<string, T>, mine: Record<string, T>, theirs: Record<string, T>): { record: Record<string, T>; keepsTheirs: boolean } {
  const map = (record: Record<string, T>) => new Map(Object.entries(record))
  const { entries, keepsTheirs } = mergeMaps<T>(map(base), map(mine), map(theirs), exact)
  return { record: Object.fromEntries(entries), keepsTheirs }
}

/**
 * A value that makes sense only as a whole. Theirs wins when mine did not change it, and mine wins otherwise. The result says
 * that it does not hold theirs only when both sides changed the value, and to different values.
 */
function mergeWhole<T>(base: T, mine: T, theirs: T): { value: T; keepsTheirs: boolean } {
  if (same(mine, base)) return { value: theirs, keepsTheirs: true }
  return { value: mine, keepsTheirs: same(theirs, base) || same(theirs, mine) }
}

function groupById(items: readonly Pick<UserItem, 'item'>[]): Map<string, UserItem['item'][]> {
  const out = new Map<string, UserItem['item'][]>()
  for (const { item } of items) out.set(item.id, [...(out.get(item.id) ?? []), item])
  return out
}

/** The user's items by ID, the ones on the map and the ones in the archive. */
const itemsById = (layer: Layer | undefined) => ({ live: groupById(layer ? userItemsOf(layer) : []), archive: groupById(layer?.archive ?? []) })

/**
 * Finds the items that the merge put both on the map and in the archive, and says which of the two goes. The item on the map
 * stays. Only when mine archived a version that is nowhere else, the archive entry stays, and theirs is reported.
 * A layer that held both before keeps both. So does one with two items of the same ID, because nothing says which of them
 * was archived.
 */
function separate(
  base: Layer | undefined,
  mine: Layer,
  theirs: Layer,
  merged: Layer,
): { fromMap: Set<string>; fromArchive: Set<string>; keepsTheirs: boolean } {
  const out = { fromMap: new Set<string>(), fromArchive: new Set<string>(), keepsTheirs: true }
  const [was, my, their, now] = [itemsById(base), itemsById(mine), itemsById(theirs), itemsById(merged)]
  for (const [id, [entry]] of now.archive) {
    const live = now.live.get(id)?.[0]
    if (!live || !entry) continue
    if ((my.live.has(id) && my.archive.has(id)) || (their.live.has(id) && their.archive.has(id))) continue
    const versions = [was, my, their, now].flatMap((side) => [side.live.get(id) ?? [], side.archive.get(id) ?? []])
    if (versions.some((items) => items.length > 1)) continue

    const before = [...(was.live.get(id) ?? []), ...(was.archive.get(id) ?? [])]
    if (!my.archive.has(id)) {
      out.fromArchive.add(id)
      out.keepsTheirs = false
    } else if ([live, ...before].some((x) => same(x, entry))) {
      out.fromArchive.add(id)
    } else {
      out.fromMap.add(id)
      out.keepsTheirs = false
    }
  }
  return out
}

/**
 * True when an item that mine and theirs both hold is not in the merged layer, on the map or in the archive. It happens only
 * when a layer holds the same item more than once, and each side dropped or changed another copy of it.
 */
function dropsShared(mine: Layer, theirs: Layer, merged: Layer): boolean {
  const all = (l: Layer) => groupById([...userItemsOf(l), ...l.archive])
  const [my, now] = [all(mine), all(merged)]
  const holds = (side: typeof my, item: UserItem['item']) => (side.get(item.id) ?? []).some((x) => same(x, item))
  return [...userItemsOf(theirs), ...theirs.archive].some(({ item }) => holds(my, item) && !holds(now, item))
}

/** True when a list or a record of the layer is longer than a layer may hold. The values in it and the whole values were checked when they were read. */
function overLimit(layer: Layer): boolean {
  const size = (record: object) => Object.keys(record).length
  return (
    layer.notes.length > LAYER_LIMITS.notes ||
    layer.marks.length > LAYER_LIMITS.marks ||
    layer.archive.length > LAYER_LIMITS.archive ||
    layer.answers.length > LAYER_LIMITS.answers ||
    layer.kept.length > LAYER_LIMITS.answers ||
    size(layer.positions) > LAYER_LIMITS.positions ||
    size(layer.sizes) > LAYER_LIMITS.sizes
  )
}

/**
 * The record of what was sent changes with a send, and when the app moves a drawing. A send on one side wins over a record
 * that only followed a drawing, which loses nothing that the user did.
 */
function mergeSent(base: Layer['sent'], mine: Layer['sent'], theirs: Layer['sent']): ReturnType<typeof mergeWhole<Layer['sent']>> {
  /** A side that has a send that the other side did not see, and the other side has none. */
  const only = (side: Layer['sent'], other: Layer['sent']) =>
    base !== undefined &&
    side !== undefined &&
    side.feedbackId !== base.feedbackId &&
    Date.parse(side.at) >= Date.parse(base.at) &&
    other?.feedbackId === base.feedbackId
  if (only(theirs, mine)) return { value: theirs, keepsTheirs: true }
  if (only(mine, theirs)) return { value: mine, keepsTheirs: true }
  return mergeWhole(base, mine, theirs)
}

/** Every field of the layer by name, so a new field of the schema does not compile until the merge names it. */
type EveryField = { [K in keyof Required<Layer>]: Layer[K] }

/** `base` is the last layer both sides shared, or undefined when they never did. */
export function mergeLayers(base: Layer | undefined, mine: Layer, theirs: Layer): MergeResult {
  if (mine.boardId !== theirs.boardId) return { ok: false, reason: 'board' }
  const notes = mergeList(base?.notes ?? [], mine.notes, theirs.notes, byId)
  const marks = mergeList(base?.marks ?? [], mine.marks, theirs.marks, byId)
  const archive = mergeList(base?.archive ?? [], mine.archive, theirs.archive, archiveKind)
  const answers = mergeList(base?.answers ?? [], mine.answers, theirs.answers, byId)
  const kept = mergeList(base?.kept ?? [], mine.kept, theirs.kept, bySelf)
  // The places belong to the board they were made for, so the two fields are one value.
  const places = (l: Layer | undefined) => ({ placed: l?.placed, laidOut: l?.laidOut })
  const where = mergeWhole(places(base), places(mine), places(theirs))
  const positions = mergeLayout(base?.positions ?? {}, mine.positions, theirs.positions)
  const sizes = mergeLayout(base?.sizes ?? {}, mine.sizes, theirs.sizes)
  const sent = mergeSent(base?.sent, mine.sent, theirs.sent)
  const reviewed = mergeWhole(base?.reviewed, mine.reviewed, theirs.reviewed)

  const fields: EveryField = {
    format: mine.format,
    schemaVersion: mine.schemaVersion,
    boardId: mine.boardId,
    positions: positions.record,
    sizes: sizes.record,
    placed: where.value.placed,
    notes: notes.list,
    marks: marks.list,
    archive: archive.list,
    answers: answers.list,
    kept: kept.list,
    sent: sent.value,
    reviewed: reviewed.value,
    laidOut: where.value.laidOut,
  }
  const { fromMap, fromArchive, keepsTheirs } = separate(base, mine, theirs, fields)
  const onMap = <T extends { id: string }>(list: T[]) => list.filter((x) => !fromMap.has(x.id))
  const layer: Layer = {
    ...fields,
    notes: onMap(fields.notes),
    marks: onMap(fields.marks),
    archive: fields.archive.filter((e) => !fromArchive.has(e.item.id)),
  }
  for (const key of ['placed', 'sent', 'reviewed', 'laidOut'] as const) if (layer[key] === undefined) delete layer[key]

  if (overLimit(layer)) return { ok: false, reason: 'limit' }
  const lists = [notes, marks, archive, answers]
  const others = [positions, sizes, where, sent, reviewed]
  return {
    ok: true,
    layer,
    keepsTheirs: keepsTheirs && lists.every((l) => l.keepsTheirs) && others.every((x) => x.keepsTheirs) && !dropsShared(mine, theirs, layer),
  }
}
