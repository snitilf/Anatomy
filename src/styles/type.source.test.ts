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
  // An icon is 14px in a control, a row or a notice, 12px beside small words, and 16px at most, always with a 1.5px stroke.
  const SIZES = new Set(['12', '14', '16'])
  /** Every JSX element of a source, with its tag and the text of its attributes. Braces may nest two deep. */
  const elements = (source: string) =>
    [...source.matchAll(/<([A-Za-z][\w.]*)\b((?:[^>{}]|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*?)\/?>/g)].map((m) => ({ tag: m[1]!, attributes: m[2]! }))
  /** What is wrong with the size and the stroke of an icon, or nothing. A size may choose between two sizes, as `iconOnly ? 14 : 16`. */
  const iconBreak = (attributes: string) => {
    const size = attributes.match(/\bsize=\{([^}]*)\}/)?.[1]
    const stroke = attributes.match(/\bstrokeWidth=\{([^}]*)\}/)?.[1]
    const numbers = size?.match(/\d[\d.]*/g) ?? []
    if (stroke !== '1.5') return `strokeWidth ${stroke ?? 'missing, so 2'}`
    if (numbers.length === 0 || !numbers.every((n) => SIZES.has(n))) return `size ${size ?? 'missing, so 24'}`
    return undefined
  }
  const lucide = (source: string) =>
    new Set(
      [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'lucide-react'/g)].flatMap((m) =>
        m[1]!
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part && !part.startsWith('type '))
          .map((part) => part.split(/\s+as\s+/).pop()!),
      ),
    )

  it('draws every lucide icon, and every component that takes a stroke, at 12, 14 or 16px with a 1.5px stroke', () => {
    const found: string[] = []
    for (const path of sourceFiles('src').filter((file) => file.endsWith('.tsx'))) {
      const source = readFileSync(path, 'utf8')
      const icons = lucide(source)
      // A lowercase tag is SVG that the app draws itself, such as a line of the legend, and keeps its own stroke.
      for (const { tag, attributes } of elements(source)) {
        if (!icons.has(tag) && !(/^[A-Z]/.test(tag) && /\bstrokeWidth=/.test(attributes))) continue
        const broken = iconBreak(attributes)
        if (broken) found.push(`${path}: <${tag}> ${broken}`)
      }
    }
    expect(found).toEqual([])
  })

  it('reads a missing stroke, a stroke of its own and a size of its own as a break', () => {
    expect(iconBreak(' size={14} aria-hidden="true" ')).toBe('strokeWidth missing, so 2')
    expect(iconBreak(' size={14} strokeWidth={2} ')).toBe('strokeWidth 2')
    expect(iconBreak(' size={18} strokeWidth={1.5} ')).toBe('size 18')
    expect(iconBreak(' size={iconOnly ? 14 : 16} strokeWidth={1.5} ')).toBeUndefined()
    expect(elements('<X className={clsx(a, { b: c })} size={12} strokeWidth={1.5} />')).toEqual([
      { tag: 'X', attributes: ' className={clsx(a, { b: c })} size={12} strokeWidth={1.5} ' },
    ])
  })
})
