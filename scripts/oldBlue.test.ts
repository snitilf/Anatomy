import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { filesUnder, parse, type Declaration } from './lib/css.ts'

const root = process.cwd()
const SELF = 'scripts/oldBlue.test.ts'

// The blue of the first palette, which the redesign removed, as hex values and as the rgb() triples of two of them.
const OLD_BLUE = ['0863dc', '0046a4', '0051bc', '1f6fe6', '92c1ff', '77b0ff', '8 99 220', '31 111 230', '8, 99, 220', '31, 111, 230']

// The warm neutrals, the ink and the hues of the second palette (Paper, Stone, Graphite, Slate, Indigo, Coral, Amber, Sage, Crimson, Sky),
// which Quartz replaced: every step that the app drew with.
const OLD_PAPER = [
  ...['f3f1ec', 'edebe6', 'dad6cd', 'fbf6ed', '3c3a36', '252420', '1f1e1c', 'ecebe8', 'f8f7f4', '3b3a38'],
  ...['4f5359', '6b6f76', '82868e', 'b9bec6', '9da2a9', 'd3d8e0', '5b78fa', '3a4fd1', '7e9aff', 'b27901', 'e0a23a', 'cadfc6'],
  ...['5b7457', '90aa8d', '8d2e1a', 'b1432c', 'ffa28c', 'ec7e65', '3071a1', '6ba8d9', '912727', 'ffa099', 'f17771', 'c23b3b'],
  ...['31 30 28', '236 235 232', '31, 30, 28', '236, 235, 232', '48 113 161', '107 168 217'],
]

// The files that hold an old value on purpose: the decision records, which are never edited, and the notes of a release.
const HISTORY = /^docs\/(adr|release-notes)\//

// A literal color in the source of the interface. Everything that draws must read a token instead.
const HEX_COLOR = /(#|%23)[0-9a-fA-F]{3,8}\b/
const RGB_COLOR = /(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/i

// A token that names a hue. No shadow, edge or border may carry one: an edge or a fill says the state instead.
const HUE = /var\(--(accent|yours|attention|line-strong|danger|warning|success|group)/
// A token that names a state. A border says it only on a control that is named for danger, error or invalid.
const STATE = /var\(--(attention|warning|success|danger)/
// A line or a group area reads group tokens only, so Amber and Sage as a group hue can never be read as a state. Coral is left out: it is the word of a Changed tab on a line.
const GROUP_CLASH = /var\(--(warning|success|danger)/

// The files whose whole job is color: the tokens themselves, and the lesson kit, which carries its own small palette because
// it also renders outside the app.
const COLOR_FILES = new Set(['src/styles/tokens.css', 'src/lessons/kit/iso.css'])

// The files that draw lines and group areas. They read group tokens only, so Amber and Sage as a group hue can never look
// like warning and done. A file lands here when the task that creates it lands.
const LINE_FILES = [
  'src/canvas/RelationshipEdge.module.css',
  'src/canvas/RelationshipEdge.tsx',
  'src/canvas/ManualEdge.tsx',
  'src/canvas/GroupNode.module.css',
  'src/canvas/buildGraph.ts',
  'src/canvas/mapGeometry.ts',
  'src/canvas/emphasis.ts',
  'src/board/hue.ts',
]

// The gradients that stay: masks that fade a clipped note, the flat fill of the overview rows, and the veil of the far view.
// Each one is a mask or a flat fill, never a wash of color.
const GRADIENT_OK: Record<string, (declaration: Declaration) => boolean> = {
  'src/canvas/FarLayer.module.css': ({ value }) => value.includes('linear-gradient(var(--bg) var(--edge), transparent var(--edge))'),
  'src/whiteboard/nodes.module.css': ({ property }) => property.endsWith('mask-image'),
  'src/overview/Overview.module.css': ({ value }) => value.includes('linear-gradient(var(--hover), var(--hover)), var(--bg)'),
}

// A color that is made for a thin line or for words. It is darkened (in light) to hold 3:1 or 4.5:1 there, and turns brown and black as a fill.
const LINE_INK = /var\(--group-line/
const TEXT_INK = /var\(--(fg(-[234])?|[a-z]+-text|icon)\)/
// The fills that may read a text token on its own: the 4px bullet of a list, which is a glyph.
const TEXT_FILL_OK = (declaration: Declaration) => declaration.path === 'src/inspector/view.module.css' && declaration.selector === '.bullets li::before'

/** A shape that is filled with a color made for lines or for words, or nothing. A marker has its own fills: --group-mark and --group-mark-tint. */
function fillBreak(declaration: Declaration): string | undefined {
  const { property, value } = declaration
  const fills = /^(background(-color|-image)?|fill)$/.test(property)
  if (fills && LINE_INK.test(value)) return `a filled shape takes a line color: ${value}`
  // A mix of a text color into a ground is a wash, and a glyph or an arrowhead is words or a line that SVG draws with a fill.
  if (property.startsWith('background') && !value.includes('color-mix(') && TEXT_INK.test(value) && !TEXT_FILL_OK(declaration)) {
    return `a filled shape takes a text color: ${value}`
  }
  // A token that a fill reads may not stand for a line color either.
  if (property.startsWith('--') && !/^--(group-line|lit)/.test(property) && LINE_INK.test(value)) return `a token stands for a line color: ${value}`
  if (/^--group-(mark|ink)/.test(property) && /var\(--(fg|[a-z]+-text|line)/.test(value)) return `a mark takes a text color: ${value}`
  return undefined
}

const BORDER = /^border(-(top|right|bottom|left|inline|block)(-(start|end))?)?(-color)?$/
const OUTLINE = /^outline(-color)?$/
// A token of the user's sky, of a group hue, or of the coral path. A border that reads one is tinted.
const TINT = /var\(--(yours|group-|line-strong)/

// The tinted edges that the design keeps, each by name. The selected card takes --accent, which is ink and not a tint, so it needs
// no entry. A test fails when an entry no longer matches a declaration, so the list can only shrink.
const TINTED_EDGE_OK: Array<{ name: string; ok: (declaration: Declaration) => boolean }> = [
  {
    name: 'the outline of a group area, in its own hue',
    ok: ({ path, value }) => path === 'src/canvas/GroupNode.module.css' && value === '1px solid var(--group-edge)',
  },
  {
    name: 'the edge of a card on the path of a walkthrough, near and far',
    ok: ({ path, selector, value }) =>
      path === 'src/canvas/CardNode.module.css' && selector.endsWith('.card[data-highlighted]') && value === 'var(--line-strong)',
  },
  {
    // A present use that the rule does not name: a sky ring on a card, which the user drags to draw a link.
    name: 'the handle that draws a link',
    ok: ({ path, selector, value }) => path === 'src/canvas/CardNode.module.css' && selector === '.drawHandle' && value === '1.5px solid var(--yours-ink)',
  },
]

/** The rule of the palette that a declaration breaks, or nothing. */
function ruleBreak(declaration: Declaration): string | undefined {
  const fill = fillBreak(declaration)
  if (fill) return fill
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
  // No glass and no blend: a surface is flat and opaque, and a color is never mixed with what lies under it by the browser.
  if (/^(-webkit-)?backdrop-filter$/.test(declaration.property) || declaration.property === 'mix-blend-mode') return `glass or a blend: ${declaration.property}`
  if (/^(-webkit-)?filter$/.test(declaration.property) && /blur\(/.test(declaration.value)) return `a blur: ${declaration.value}`
  // A border in a state color belongs to a control that says danger, error or invalid in its own name.
  if (BORDER.test(declaration.property) && STATE.test(declaration.value)) {
    if (!/danger|error|invalid/i.test(declaration.selector)) return `a border names a state: ${declaration.value}`
  }
  // No tinted border on a neutral surface: only the outline of a group has a hue, and the edge of a card on a walkthrough is coral.
  if ((BORDER.test(declaration.property) || OUTLINE.test(declaration.property)) && TINT.test(declaration.value)) {
    if (!TINTED_EDGE_OK.some(({ ok }) => ok(declaration))) return `a border names a hue: ${declaration.value}`
  }
  return undefined
}

// Coral says "look here": what needs the user, and the path of a walkthrough. Each file that reads it is listed with its use,
// so a new use is a reviewed edit of this list. A file leaves the list when it stops reading coral.
const CORAL = /(?<![\w-])--(attention|line-strong|guide)(?![\w-])|(?<![\w-])--attention-[a-z]+/
const CORAL_FILES: Record<string, string> = {
  'src/app/EmptyState.module.css': 'the path line of the example map under the pointer',
  'src/canvas/CardNode.module.css': 'the edge of a card on the path of a walkthrough',
  'src/canvas/Legend.tsx': 'the path line in the legend',
  'src/canvas/RelationshipEdge.module.css': 'the path line, and the word of a Changed tab on a line',
  'src/canvas/SnapGuides.module.css': 'the guides that show while a card is dragged',
  'src/canvas/buildGraph.ts': 'the ink of a line on the path',
  'src/overview/Overview.module.css': 'the dot of a changed row',
  'src/status/state.ts': 'an answer, which waits for the user',
}

// Sky is the user's own work only: their notes, marks, drawings and parts. Each file that reads it is listed with its use.
const SKY = /(?<![\w-])--yours(?![\w])/
const SKY_FILES: Record<string, string> = {
  'src/app/GroupMarker.module.css': "the marker of the user's new parts",
  'src/app/rows.module.css': "the mark of a row that is the user's",
  'src/canvas/CardNode.module.css': "a card with the user's notes, and the handles that draw a link",
  'src/canvas/FarLayer.module.css': "the user's links and marks in the far view",
  'src/canvas/Legend.module.css': "the user's marks in the legend",
  'src/canvas/Legend.tsx': "the user's line in the legend",
  'src/canvas/ManualEdge.tsx': 'a line that the user drew',
  'src/canvas/RelationshipEdge.module.css': 'the label of a link that the user drew',
  'src/canvas/RelationshipEdge.tsx': 'a line that the user moved',
  'src/canvas/buildGraph.ts': 'the ink of a line that the user moved',
  'src/canvas/emphasis.ts': 'the faded label of a link that the user drew',
  'src/canvas/kinds.ts': "the style of the user's lines",
  'src/export/saveSvg.ts': "the user's marks in the exported picture",
  'src/inspector/Flow.module.css': "the glyph of the user's link, or of an end the user moved, in a flow",
  'src/inspector/notes.module.css': "the user's notes",
  'src/inspector/view.module.css': "the user's group and items in the sidebar",
  'src/overview/Detail.module.css': "the user's items in a detail",
  'src/overview/Overview.module.css': "the user's rows in the Overview",
  'src/status/state.ts': 'an item the user has not sent',
  'src/whiteboard/Editor.module.css': 'the words and the sticky note that the user is writing',
  'src/whiteboard/nodes.module.css': "the user's shapes and notes on the map",
  'src/whiteboard/whiteboard.module.css': "the user's drawings",
}

/** The source files of the interface that name a token, the tokens and the tests aside. */
function readersOf(token: RegExp): string[] {
  return filesUnder(['src'])
    .filter((path) => /\.(css|ts|tsx)$/.test(path) && !/\.test\.(ts|tsx)$/.test(path) && path !== 'src/styles/tokens.css')
    .filter((path) => token.test(readFileSync(join(root, path), 'utf8')))
    .sort()
}

describe('where coral and sky may be used', () => {
  it.each([
    ['coral (--attention*, --line-strong, --guide)', CORAL, CORAL_FILES],
    ['sky (--yours*)', SKY, SKY_FILES],
  ])('reads %s only in the files listed for it, and every listed file still reads it', (_, token, allowed) => {
    const readers = readersOf(token)
    expect(
      readers.filter((path) => !(path in allowed)).map((path) => `${path} reads the color and is not in the list`),
      'a new use of the color: check that it does the one job of that color, then add the file and its use to the list',
    ).toEqual([])
    expect(
      Object.keys(allowed)
        .filter((path) => !readers.includes(path))
        .map((path) => `${path} is in the list and no longer reads the color`),
    ).toEqual([])
  })

  it('reads a token name as a use, also in a script, and not a longer name that starts with it', () => {
    expect(CORAL.test("answered: { glyph: '--attention', text: '--attention-text' }")).toBe(true)
    expect(CORAL.test('stroke: var(--line-strong);')).toBe(true)
    expect(CORAL.test('stroke: var(--guide);')).toBe(true)
    expect(CORAL.test('border: 1px solid var(--line-strong-2); --guide-width: 2px')).toBe(false)
    expect(SKY.test("'--lit': 'var(--yours-ink)'")).toBe(true)
    expect(SKY.test('color: var(--yoursy)')).toBe(false)
  })
})

describe('the palette of the redesign', () => {
  it.each([
    ['the old blue', OLD_BLUE],
    ['the warm palette', OLD_PAPER],
  ])('keeps %s out of the source', (_, values) => {
    const offenders: string[] = []
    for (const path of filesUnder(['src', 'e2e', 'public', 'scripts', 'docs', 'index.html'])) {
      if (path === SELF || (values === OLD_PAPER && HISTORY.test(path))) continue
      const bytes = readFileSync(join(root, path))
      if (bytes.includes(0)) continue // a file with a zero byte is binary, not text
      const text = bytes.toString('utf8').toLowerCase()
      for (const value of values) if (text.includes(value)) offenders.push(`${path} holds ${value}`)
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

  it.each(TINTED_EDGE_OK.map(({ name, ok }) => [name, ok] as const))('still draws %s, so its entry in the list of tinted edges stays', (_, ok) => {
    const sheets = filesUnder(['src']).filter((path) => path.endsWith('.css') && !path.startsWith('src/lessons/'))
    expect(sheets.some((path) => parse(path, readFileSync(join(root, path), 'utf8')).some(ok))).toBe(true)
  })

  it.each([
    ['a border in sky', '.note { border: 1px solid var(--yours) }'],
    ['an edge in the ink of the user', '.note { border-left-color: var(--yours-ink) }'],
    ['an outline in a group hue', '.row { outline: 2px solid var(--group-line-2) }'],
    ['a border in the path color', '.card { border-color: var(--line-strong) }'],
  ])('catches %s on a neutral surface', (_, css) => {
    expect(parse('src/x.module.css', css).map(ruleBreak).filter(Boolean)).toEqual([expect.stringContaining('a border names a hue')])
  })

  it.each([
    ['frosted glass', '.panel { backdrop-filter: blur(12px) }'],
    ['frosted glass in Safari', '.panel { -webkit-backdrop-filter: saturate(1.5) }'],
    ['a blur', '.veil { filter: blur(4px) }'],
    ['a blend', '.mark { mix-blend-mode: multiply }'],
  ])('catches %s', (_, css) => {
    expect(parse('src/x.module.css', css).map(ruleBreak).filter(Boolean)).toHaveLength(1)
  })

  it('fills no shape from a script with a color made for lines', () => {
    const offenders: string[] = []
    for (const path of filesUnder(['src'])) {
      if (!/\.(ts|tsx)$/.test(path) || /\.test\.(ts|tsx)$/.test(path)) continue
      for (const [index, line] of readFileSync(join(root, path), 'utf8').split('\n').entries()) {
        if (/(background(Color)?|fill)['"]?\s*[:=]\s*\{?\s*[`'"]?[^,;]*var\(--group-line/.test(line)) offenders.push(`${path}:${index + 1} ${line.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it.each([
    ['a swatch', '.swatch { background: var(--group-line) }'],
    ['a swatch of one hue', '.swatch { background-color: var(--group-line-2) }'],
    ['a dot that SVG draws', '.dot { fill: var(--group-line) }'],
    ['a mix of the line color', '.tile { background: color-mix(in srgb, var(--group-line) 60%, white) }'],
    ['a mark that stands for the line color', '.bar { --group-mark: var(--group-line-3) }'],
    ['a mark that stands for the text color', '.bar { --group-mark: var(--fg-2) }'],
    ['a block in ink', '.tab { background: var(--fg) }'],
    ['a block in a state word', '.tab { background: var(--attention-text) }'],
  ])('catches %s that is filled with a color made for lines or words', (_, css) => {
    expect(parse('src/x.module.css', css).map(fillBreak).filter(Boolean)).toHaveLength(1)
  })

  it.each([
    ['a marker with its own fill', '.swatch { background: var(--group-mark) }'],
    ['a tile with its own tint', '.tile { background: var(--group-mark-tint) }'],
    ['a line', '.line { stroke: var(--group-line); border-color: var(--group-line) }'],
    ['a wash of the text color', '.bar { background: color-mix(in srgb, var(--fg) 4%, var(--bg)) }'],
    ['a glyph', '.glyph { fill: var(--fg); color: var(--fg-2) }'],
    ['a button', '.primary { background: var(--accent-fill) }'],
  ])('lets %s pass', (_, css) => {
    expect(parse('src/x.module.css', css).map(fillBreak).filter(Boolean)).toEqual([])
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
