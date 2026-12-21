import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Every file under a folder, each folder walked in full, as a path from the repository root, test files aside. */
function sourceFiles(folder: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (!/\.test\.(ts|tsx)$/.test(entry.name)) out.push(path)
    }
  }
  walk(folder)
  return out
}

// The owner asked for regular digits, so every number uses the proportional figures of the sans face.
// The mono face stays for code, file paths, and the prompt wells, and this list names every file allowed to use it.
const monoAllowed = new Set([
  'src/index.css', // The code and samp rule.
  'src/inspector/view.module.css', // Code in a part's explanation, and the paths of its references.
  'src/app/EmptyState.module.css', // The path of the folder the app watches.
  'src/app/SendMenu.module.css', // The path line, and the prompt well.
  'src/app/Notices.module.css', // The file name a notice is about.
  'src/app/HowToDialog.module.css', // The path line, and the prompt well of the dialog.
  'src/app/RevisionBanner.module.css', // The words of the check, in a code element.
])

describe('figures and the mono face', () => {
  const files = sourceFiles('src')

  it('sets no tabular-nums in any CSS file, so digits keep the proportional figures of their font', () => {
    const offenders = files.filter((path) => path.endsWith('.css') && readFileSync(path, 'utf8').includes('tabular-nums'))
    expect(offenders).toEqual([])
  })

  it('gives the mono face only to the files that hold code or path styles', () => {
    const offenders = files.filter((path) => readFileSync(path, 'utf8').includes('var(--font-mono)')).filter((path) => !monoAllowed.has(path))
    expect(offenders).toEqual([])
  })
})

describe('icons', () => {
  // The line of an icon is in its path, the regular weight of Phosphor, and `src/icons/icons.test.tsx` holds its sizes.
  /** Every component a source draws with a stroke width of its own. A lowercase tag is SVG that the app draws itself. */
  const stroked = (source: string) =>
    [...source.matchAll(/<([A-Z][\w.]*)\b((?:[^>{}]|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*?)\/?>/g)].filter((m) => /\bstrokeWidth=/.test(m[2]!)).map((m) => m[1]!)

  it('gives no component a stroke width, so every icon keeps the line of its weight', () => {
    const found = sourceFiles('src')
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((path) => stroked(readFileSync(path, 'utf8')).map((tag) => `${path}: <${tag}>`))
    expect(found).toEqual([])
  })

  it('reads a stroke width on a component as a break, and leaves a line the app draws itself alone', () => {
    expect(stroked('<X className={clsx(a, { b: c })} size={12} strokeWidth={1.5} />')).toEqual(['X'])
    expect(stroked('<path d={d} strokeWidth={1.5} />')).toEqual([])
  })
})
