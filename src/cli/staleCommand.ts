import { PATCH_LIMITS } from './apply.ts'
import { isResult, loadBoard } from './readCommands.ts'
import { count, cutText, jsonLine, shown, type CliIo, type CliResult } from './output.ts'
import { must } from '../util/must.ts'

// `stale`: which parts cite files that changed. The changed paths come from stdin, one per line or ending with a NUL, for example from
// `git diff --name-only --no-renames -z main`. Paths are compared as text with the paths that the parts cite. No
// changed file is opened, no folder is listed, and nothing is started. A part that is not listed was not matched,
// which says nothing about whether it is still true.

export interface StaleOptions {
  board: string | undefined
  json: boolean
}

/** Paths of one part that are listed. The rest are counted. */
const MAX_PATHS = 25
/** Longest path in a printed line. */
const PATH = 600
const NAME = 80

/** A path as text: forward slashes, no repeated slashes, no leading `./`, no `/./` inside, and no trailing `/`. */
function normal(path: string): string {
  let p = path
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
  while (p.includes('/./')) p = p.replace(/\/(?:\.\/)+/g, '/')
  while (p.startsWith('./')) p = p.slice(2)
  if (p.endsWith('/')) p = p.slice(0, -1)
  return p === '.' ? '' : p
}

/** A cited path: a line number such as `:42` or `:10-30`, or an anchor such as `#L10`, at the end is not part of the name. A `#` after a
 * slash, or with a slash after it, is part of the name, as in `docs/C#/intro.md` or `notes/#1 plan.md`. */
const reference = (path: string): string => normal(path.trim().replace(/(?::\d+(?:[-:]\d+)*|(?<=[^/])#[^/]*)$/, ''))

export function runStale(options: StaleOptions, io: CliIo): CliResult {
  const file = options.board ?? io.defaultBoard
  const loaded = loadBoard(file, io, options.json)
  if (isResult(loaded)) return loaded
  const input = io.stdin()
  if (!input.ok) return { code: 2, stdout: '', stderr: `Cannot read the changed paths from stdin: ${input.reason}.\n` }
  if (new TextEncoder().encode(input.text).length > PATCH_LIMITS.bytes) {
    return {
      code: 2,
      stdout: '',
      stderr: `Too many changed paths: stdin has more than ${PATCH_LIMITS.bytes.toLocaleString('en-US')} bytes. Give fewer paths.\n`,
    }
  }

  // Git prints a path on each line, or ends it with a NUL when it is run with -z.
  const changed = [
    ...new Set(
      input.text
        .replace(/^\uFEFF/, '')
        .split(/\r?\n|\0/)
        .map(normal)
        .filter((p) => p !== ''),
    ),
  ]
  // A cited path, whether a file or a folder, names the changed paths that equal it or lie below it. An empty one cites nothing.
  const cited = new Map<string, number[]>()
  loaded.board.components.forEach((component, index) => {
    for (const ref of component.source.references) {
      const path = reference(ref.path ?? '')
      if (path !== '' && !cited.get(path)?.includes(index)) cited.set(path, [...(cited.get(path) ?? []), index])
    }
  })
  const found = loaded.board.components.map(() => [] as string[])
  for (const path of changed) {
    // The path and each folder above it, so the work grows with the input and not with the references.
    const hit = new Set<number>()
    for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) for (const index of cited.get(path.slice(0, end)) ?? []) hit.add(index)
    for (const index of hit) must(found[index]).push(path)
  }
  const parts = loaded.board.components.flatMap((component, index) =>
    must(found[index]).length > 0 ? [{ id: component.id, label: component.label, paths: must(found[index]) }] : [],
  )

  const shownFile = io.display(file)
  if (options.json) {
    const report = {
      file: shownFile,
      changed: changed.length,
      parts: parts.map((p) => ({
        id: p.id,
        label: p.label,
        paths: p.paths.slice(0, MAX_PATHS).map((path) => cutText(path, PATH)),
        omittedPaths: Math.max(0, p.paths.length - MAX_PATHS),
      })),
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
