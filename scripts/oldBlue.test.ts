import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const SELF = 'scripts/oldBlue.test.ts'

// The blue of the first palette, which the redesign removed, as hex values and as the rgb() triples of two of them.
const OLD_BLUE = ['0863dc', '0046a4', '0051bc', '1f6fe6', '92c1ff', '77b0ff', '8 99 220', '31 111 230', '8, 99, 220', '31, 111, 230']

// A literal color in the source of the interface. Everything that draws must read a token instead.
const HEX_COLOR = /(#|%23)[0-9a-fA-F]{3,8}\b/
const RGB_COLOR = /(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/i

// A token that names a hue. No shadow, edge or border may carry one: an edge or a fill says the state instead.
const HUE = /var\(--(accent|yours|attention|line-strong|danger|warning|success|group)/
// A token that names a state. A line or a group area reads group tokens only, so a hue can never be read as a state.
const STATE = /var\(--(attention|warning|success|danger)/
// The states whose colors are also group hues (Amber and Sage) or mean failure. Coral is left out: it is the path of a walkthrough, and the word of a Changed tab on a line.
const GROUP_CLASH = /var\(--(warning|success|danger)/

// The files whose whole job is color: the tokens themselves, and the lesson kit, which carries its own small palette because
// it also renders outside the app.
const COLOR_FILES = new Set(['src/styles/tokens.css', 'src/lessons/kit/iso.css', 'src/lessons/kit/iso-kit.ts'])

// The files that draw lines and group areas. They read group tokens only, so Amber and Sage as a group hue can never look
// like warning and done. A file lands here when the task that creates it lands.
const LINE_FILES = [
  'src/canvas/RelationshipEdge.module.css',
  'src/canvas/RelationshipEdge.tsx',
  'src/canvas/ManualEdge.tsx',
  'src/canvas/GroupNode.module.css',
  'src/canvas/buildGraph.ts',
  'src/canvas/emphasis.ts',
  'src/board/hue.ts',
]

/** Every file under each root, each folder walked in full, with node_modules and dist left out. */
function filesUnder(roots: string[]): string[] {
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
interface Declaration {
  path: string
  line: number
  selector: string
  property: string
  value: string
}

function parse(path: string, source: string): Declaration[] {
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

// The gradients that stay: masks that fade a clipped note, the flat fill of the overview rows, and the veil of the far view.
// Each one is a mask or a flat fill, never a wash of color.
const GRADIENT_OK: Record<string, (declaration: Declaration) => boolean> = {
  'src/canvas/FarLayer.module.css': ({ value }) => value.includes('linear-gradient(var(--bg) var(--edge), transparent var(--edge))'),
  'src/whiteboard/nodes.module.css': ({ property }) => property.endsWith('mask-image'),
  'src/overview/Overview.module.css': ({ value }) => value.includes('linear-gradient(var(--hover), var(--hover)), var(--bg)'),
}

/** The rule of the palette that a declaration breaks, or nothing. */
function ruleBreak(declaration: Declaration): string | undefined {
  // No halo: a shadow that names a hue is a halo, and the two card edges and the selected shell are the only edges drawn as a
  // shadow.
  if (declaration.property === 'box-shadow' && HUE.test(declaration.value)) {
    const cardEdge = declaration.path === 'src/canvas/CardNode.module.css' && declaration.value.includes('0 0 0 1px')
    const shellFill = declaration.path === 'src/app/Shell.module.css' && declaration.value.includes('inset') && declaration.value.includes('var(--accent-tint)')
    if (!cardEdge && !shellFill) return `a box-shadow names a hue: ${declaration.value}`
  }
  if (/gradient\(/i.test(declaration.value) && !(GRADIENT_OK[declaration.path]?.(declaration) ?? false)) {
    return 'a gradient, and no gradient but the masks and the flat fills stays'
  }
  if (declaration.property === 'text-shadow' || declaration.value.includes('drop-shadow(')) return 'a shadow on a glyph, and no glyph wears one'
  // A border in a state color belongs to a control that says danger, error or invalid in its own name.
  if (/^border(-(top|right|bottom|left|inline|block)(-(start|end))?)?(-color)?$/.test(declaration.property) && STATE.test(declaration.value)) {
    if (!/danger|error|invalid/i.test(declaration.selector)) return `a border names a state: ${declaration.value}`
  }
  return undefined
}

describe('the palette of the redesign', () => {
  it('keeps the old blue out of the source', () => {
    const offenders: string[] = []
    for (const path of filesUnder(['src', 'e2e', 'public', 'scripts', 'docs', 'index.html'])) {
      if (path === SELF) continue
      const bytes = readFileSync(join(root, path))
      if (bytes.includes(0)) continue // a file with a zero byte is binary, not text
      const text = bytes.toString('utf8').toLowerCase()
      for (const value of OLD_BLUE) if (text.includes(value)) offenders.push(`${path} holds ${value}`)
    }
    expect(offenders).toEqual([])
  })

  it('holds every color in the tokens, outside the lesson kit', () => {
    const offenders: string[] = []
    for (const path of filesUnder(['src'])) {
      if (!/\.(css|ts|tsx)$/.test(path) || /\.test\.(ts|tsx)$/.test(path) || COLOR_FILES.has(path)) continue
      const lines = readFileSync(join(root, path), 'utf8').split('\n')
      for (const [index, line] of lines.entries()) {
        if (HEX_COLOR.test(line) || RGB_COLOR.test(line)) offenders.push(`${path}:${index + 1} ${line.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('keeps the rules of the palette in every style sheet outside the lessons', () => {
    const offenders: string[] = []
    const sheets = filesUnder(['src']).filter((path) => path.endsWith('.css') && !path.startsWith('src/lessons/'))
    for (const path of sheets) {
      for (const declaration of parse(path, readFileSync(join(root, path), 'utf8'))) {
        const broken = ruleBreak(declaration)
        if (broken) offenders.push(`${declaration.path}:${declaration.line} ${broken}`)
      }
    }
    for (const path of LINE_FILES) {
      if (!existsSync(join(root, path)) || !GROUP_CLASH.test(readFileSync(join(root, path), 'utf8'))) continue
      offenders.push(`${path} a file that draws a line or an area names a state`)
    }
    expect(offenders).toEqual([])
  })

  it('reads every declaration of a sheet, also the first one after a pseudo-class and the ones in a media query', () => {
    const css =
      '.a:hover { box-shadow: 0 0 0 2px var(--accent); color: red }\n@media (width < 900px) { .b::after { border: 1px solid var(--warning) } }\n.c { background: url("x;y") }'
    const found = parse('src/x.module.css', css).map((d) => [d.selector, d.property, d.value, d.line])
    expect(found).toEqual([
      ['.a:hover', 'box-shadow', '0 0 0 2px var(--accent)', 1],
      ['.a:hover', 'color', 'red', 1],
      ['@media (width < 900px) .b::after', 'border', '1px solid var(--warning)', 2],
      ['.c', 'background', 'url("x;y")', 3],
    ])
    expect(parse('src/x.module.css', css).map(ruleBreak).filter(Boolean)).toHaveLength(2)
  })

  it('reports the line of a declaration after a multi-line comment, and judges a border by every selector above it', () => {
    const css =
      '/* one\n two\n three */\n.a {\n  color: red;\n  @media (width < 900px) {\n    border-left: 1px solid var(--danger);\n  }\n}\n.danger-box { border-color: var(--danger) }'
    const found = parse('src/x.module.css', css)
    expect(found.map((d) => [d.property, d.line])).toEqual([
      ['color', 5],
      ['border-left', 7],
      ['border-color', 10],
    ])
    expect(found.map(ruleBreak).map(Boolean)).toEqual([false, true, false])
  })
})
