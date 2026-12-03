type Value = Readonly<Record<string, unknown>>

const isObject = (value: unknown): value is Value => typeof value === 'object' && value !== null && !Array.isArray(value)
const idOf = (value: unknown) => (isObject(value) && typeof value.id === 'string' ? value.id : undefined)

function shareList(was: readonly unknown[], now: readonly unknown[]): readonly unknown[] {
  const byId = new Map(was.map((item) => [idOf(item), item]))
  const out = now.map((item, i) => {
    const id = idOf(item)
    return shareValue(id === undefined ? was[i] : byId.get(id), item)
  })
  return out.length === was.length && out.every((item, i) => item === was[i]) ? was : out
}

function shareObject(was: Value, now: Value): Value {
  const keys = Object.keys(now)
  const out = Object.fromEntries(keys.map((key) => [key, shareValue(was[key], now[key])]))
  // A key with no value says the same as a key that is not there, as in JSON.
  const all = new Set([...keys, ...Object.keys(was)])
  return [...all].every((key) => out[key] === was[key]) ? was : out
}

function shareValue(was: unknown, now: unknown): unknown {
  if (Array.isArray(was) && Array.isArray(now)) return shareList(was, now)
  return isObject(was) && isObject(now) ? shareObject(was, now) : now
}

/**
 * `now`, with every part that says the same as in `was` taken from `was`, and `was` itself when all of it does. What did not
 * change stays the same object, so nothing that shows it is drawn again. Both hold JSON. The items of a list go by their ID.
 */
export function share<T>(was: T, now: T): T {
  // Every part comes from one of the two, at the place where `now` has it.
  return shareValue(was, now) as T
}
