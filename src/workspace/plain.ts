/**
 * What a folder name or path may not show on a page: the control characters, the line and paragraph separators, the marks that set
 * the direction of text (the Arabic letter mark among them), and the byte order mark. A right-to-left override in a name would reorder the text that stands after it.
 * The terminal text drops the same ones (`UNSAFE` in `src/cli/output.ts`). Only what the page shows changes, never the name stored.
 */
// eslint-disable-next-line no-control-regex -- the control characters are the point of the pattern
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** The path without them. */
export const plainPath = (path: string): string => path.replace(HIDDEN, '')

/** The name of a folder without them. A name that is nothing else is called `Unnamed folder`. */
export function plain(name: string): string {
  const shown = plainPath(name)
  return shown === '' ? 'Unnamed folder' : shown
}
