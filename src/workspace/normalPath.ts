/**
 * A path without the separators that end it, so `/a/b/` and `/a/b` are one path. The top of a disk keeps one separator: `/`,
 * `C:\`. Nothing else changes, because the bridge takes a path as it is: a folder whose name ends with a space is not the
 * folder without it.
 */
export function normalPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  if (trimmed === '') return path.slice(0, 1)
  return /^[A-Za-z]:$/.test(trimmed) ? `${trimmed}${path.charAt(trimmed.length)}` : trimmed
}
