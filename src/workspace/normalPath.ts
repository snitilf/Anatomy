/** A path of Windows: by a drive, or by a server (`\\server\share`). On any other system a backslash is a character of a name. */
const WINDOWS = /^(?:[A-Za-z]:|\\\\)/

/**
 * A path without the separators that end it, so `/a/b/` and `/a/b` are one path. The top of a disk keeps one separator: `/`,
 * `C:\`. A Windows path loses a backslash and a slash at its end, any other path only a slash, because a backslash can end the
 * name of a folder there. Nothing else changes, because the bridge takes a path as it is: a folder whose name ends with a space
 * is not the folder without it.
 */
export function normalPath(path: string): string {
  const windows = WINDOWS.test(path)
  const trimmed = path.replace(windows ? /[\\/]+$/ : /\/+$/, '')
  if (trimmed === '') return path.slice(0, 1)
  return windows && /^[A-Za-z]:$/.test(trimmed) ? `${trimmed}${path.charAt(trimmed.length)}` : trimmed
}
