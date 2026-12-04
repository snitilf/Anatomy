import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Every path that git tracks in the repository, relative to its root. */
export function trackedFiles(root: string): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
}

/** The tracked files that hold text, with their text. A symbolic link, a deleted file and a binary file (one with a NUL byte) are left out. */
export function trackedText(root: string): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = []
  for (const path of trackedFiles(root)) {
    const full = join(root, path)
    if (!existsSync(full) || lstatSync(full).isSymbolicLink()) continue
    const bytes = readFileSync(full)
    if (bytes.includes(0)) continue
    files.push({ path, text: bytes.toString('utf8') })
  }
  return files
}
