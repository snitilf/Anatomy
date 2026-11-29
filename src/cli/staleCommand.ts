import { PATCH_LIMITS } from './apply.ts'
import { isResult, loadBoard } from './readCommands.ts'
import { count, cutText, jsonLine, shown, type CliIo, type CliResult } from './output.ts'

// `stale`: which parts cite files that changed. The changed paths come from stdin, one per line, for example from
// `git diff --name-only main`. Paths are compared as text with the paths that the parts cite. No changed file is
// opened, no folder is listed, and nothing is started. A part that is not listed was not matched, which says
// nothing about whether it is still true.

export interface StaleOptions {
  board: string | undefined
  json: boolean
}

/** Paths of one part that are listed. The rest are counted. */
const MAX_PATHS = 25
/** Longest path in a printed line. */
const PATH = 600
const NAME = 80

/** A path as text: forward slashes, no repeated slashes, no leading `./` and no `/./` inside. Never touches the file system. */
function normal(path: string): string {
  let p = path.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  while (p.includes('/./')) p = p.replace(/\/(?:\.\/)+/g, '/')
  while (p.startsWith('./')) p = p.slice(2)
  return p === '.' ? '' : p
}

/** True when the cited path names this changed path, or a folder that holds it. A folder ends with `/`, or is followed by `/`. */
function cites(reference: string, changed: string): boolean {
  if (reference.endsWith('/')) return changed.startsWith(reference)
  return changed === reference || changed.startsWith(`${reference}/`)
}

export function runStale(options: StaleOptions, io: CliIo): CliResult {
  const file = options.board ?? io.defaultBoard
  const loaded = loadBoard(file, io, options.json)
  if (isResult(loaded)) return loaded
  const input = io.stdin()
  if (!input.ok) return { code: 2, stdout: '', stderr: `Cannot read the changed paths from stdin: ${input.reason}.\n` }
  if (new TextEncoder().encode(input.text).length > PATCH_LIMITS.bytes) {
    return { code: 2, stdout: '', stderr: `Too many changed paths: stdin has more than ${PATCH_LIMITS.bytes.toLocaleString('en-US')} bytes. Give fewer paths.\n` }
  }

  const changed = [...new Set(input.text.replace(/^\uFEFF/, '').split(/\r?\n/).map(normal).filter((p) => p !== ''))]
  const parts: { id: string; label: string; paths: string[] }[] = []
  for (const component of loaded.board.components) {
    // An empty reference names no file, so it cites nothing.
    const cited = component.source.references.map((r) => normal(r.path ?? '')).filter((p) => p !== '')
    const paths = changed.filter((path) => cited.some((reference) => cites(reference, path)))
    if (paths.length > 0) parts.push({ id: component.id, label: component.label, paths })
  }

  const shownFile = io.display(file)
  if (options.json) {
    const report = {
      file: shownFile,
      changed: changed.length,
      parts: parts.map((p) => ({ id: p.id, label: p.label, paths: p.paths.slice(0, MAX_PATHS).map((path) => cutText(path, PATH)), omittedPaths: Math.max(0, p.paths.length - MAX_PATHS) })),
    }
    return { code: 0, stdout: `${jsonLine(report)}\n`, stderr: '' }
  }
  if (parts.length === 0) return { code: 0, stdout: `No part cites those files (${count(changed.length, 'path')} read).\n`, stderr: '' }
  const lines = [`${shown(shownFile, 200)}: ${count(parts.length, 'part')} ${parts.length === 1 ? 'cites' : 'cite'} files that changed`]
  for (const part of parts) {
    lines.push(`${shown(part.id, NAME)}  ${shown(part.label, NAME, true)}`)
    lines.push(...part.paths.slice(0, MAX_PATHS).map((path) => `  ${shown(path, PATH)}`))
    if (part.paths.length > MAX_PATHS) lines.push(`  ${part.paths.length - MAX_PATHS} more paths are not shown.`)
  }
  return { code: 0, stdout: `${lines.join('\n')}\n`, stderr: '' }
}
