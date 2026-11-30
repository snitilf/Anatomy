/**
 * The value, or an error when there is none.
 * Use it where the code has already shown that the value is there, such as a list item at an index that a loop bounds.
 * It replaces a non-null assertion: the check still runs, so a wrong belief fails here with a message and not later with a
 * confusing one.
 */
export function must<T>(value: T | null | undefined, what = 'a value that the code relies on'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}, but there is none.`)
  return value
}
