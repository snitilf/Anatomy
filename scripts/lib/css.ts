import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// A small reader of the style sheets, for the tests that hold the rules of the design.

const root = process.cwd()

/** Every file under each root, each folder walked in full, with node_modules and dist left out. Paths are relative to the repository. */
export function filesUnder(roots: string[]): string[] {
  const out: string[] = []
  const visit = (path: string, directory: boolean) => {
    if (!directory) {
      out.push(path)
      return
    }
    for (const entry of readdirSync(join(root, path), {
      withFileTypes: true,
    })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue
      visit(join(path, entry.name), entry.isDirectory())
    }
  }
  for (const path of roots) visit(path, statSync(join(root, path)).isDirectory())
  return out
}

/** One declaration of a style sheet, with the selector of the rule it sits in. Comments are stripped first. */
export interface Declaration {
  path: string
  line: number
  selector: string
  property: string
  value: string
}

export function parse(path: string, source: string): Declaration[] {
  // A comment becomes blank lines, so the line numbers of the report still point at the file.
  const css = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
  const out: Declaration[] = []
  // Walk the sheet one character at a time. The text before a `{` is a selector (or an at-rule); the text before a `;` or a `}`
  // inside a block is a declaration, unless it opens a nested block. Parentheses and quotes hold `;` and `{` that do not split.
  const preludes: string[] = []
  let start = 0
  let depth = 0
  let quote = ''
  const emit = (end: number) => {
    const text = css.slice(start, end)
    const colon = text.indexOf(':')
    if (colon > 0 && preludes.length > 0) {
      out.push({
        path,
        line: css.slice(0, start + text.length - text.trimStart().length).split('\n').length,
        selector: preludes.join(' '),
        property: text.slice(0, colon).trim().toLowerCase(),
        value: text.slice(colon + 1).trim(),
      })
    }
  }
  for (let index = 0; index < css.length; index++) {
    const char = css[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '(') depth++
    else if (char === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && char === '{') {
      preludes.push(css.slice(start, index).trim())
      start = index + 1
    } else if (depth === 0 && char === ';') {
      emit(index)
      start = index + 1
    } else if (depth === 0 && char === '}') {
      emit(index)
      preludes.pop()
      start = index + 1
    }
  }
  return out
}
