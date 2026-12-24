import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import baseline from './controls.baseline.json'
import { filesUnder, parse } from '../../scripts/lib/css.ts'

/*
 * One file owns each kind of control: buttons, list rows, and the segmented control. Every other style sheet reaches
 * them through a shared class. This ratchet counts what is left by hand, and each change that adopts the shared
 * classes lowers the numbers in controls.baseline.json. A count may fall; it must not rise.
 */
const OWNERS = ['src/app/buttons.module.css', 'src/app/rows.module.css', 'src/app/Segmented.module.css']
const CONTROL_TOKENS = ['--control-sm', '--control-md', '--control-lg'] as const

const cssFiles = filesUnder(['src']).filter((path) => path.endsWith('.css'))

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** Every style sheet in src except the three that own a kind of control, with comments removed. */
const sheets = cssFiles.map((file) => ({ file, css: strip(readFileSync(file, 'utf8')) })).filter((sheet) => !OWNERS.includes(sheet.file))

const count = (pattern: RegExp) => sheets.reduce((total, sheet) => total + (sheet.css.match(pattern)?.length ?? 0), 0)

describe('the control ratchet', () => {
  it('has at most as many hand-written appearance resets as recorded, outside the three owner files', () => {
    expect(count(/appearance:\s*none/g)).toBeLessThanOrEqual(baseline.appearanceNone)
  })

  it('has at most as many hand-written 28px control heights as recorded, outside the three owner files', () => {
    // A height, a minimum height, or the row height variable, set to 28px by hand (or through the row variable's fallback).
    expect(count(/(?:^|[\s;{])(?:min-)?height:\s*(?:var\(--row,\s*)?28px|--row:\s*28px/g)).toBeLessThanOrEqual(baseline.height28)
  })

  it('names the three owner files, and they exist', () => {
    const present = cssFiles
    for (const owner of OWNERS) expect(present, `${owner} is missing`).toContain(owner)
  })

  it('ensures shared row classes have no hover-in transition delay', () => {
    const rowsCss = strip(readFileSync(resolve('src/app/rows.module.css'), 'utf8'))
    expect(rowsCss).not.toMatch(/\.row\s*\{[^}]*transition:/)
    expect(rowsCss).not.toMatch(/\.row:hover\s*\{[^}]*transition:/)
  })
})

/** Whether a declaration paints a hover, press or chosen fill on a row: an element that is a list row by its name or its role. */
const paintsRowFill = (selector: string, property: string) => {
  const subject =
    selector
      .split(/[\s>+~,]+/)
      .filter(Boolean)
      .pop() ?? ''
  const state = /:hover|:active|\[data-highlighted|\[data-selected|\[data-picked|\[aria-current|\[aria-selected|\[aria-checked/.test(selector)
  const row = /^(?:li\b|\.[\w-]*(?:row|item|entry|option|result)[\w-]*|\[role=['"]?(?:option|menuitem|treeitem|row))/i.test(subject)
  return /^background(?:-color)?$/.test(property) && state && row
}

describe('the one row', () => {
  it('is the only style that paints a hover, press or chosen fill for a row', () => {
    const found = cssFiles
      .filter((file) => file !== 'src/app/rows.module.css')
      .flatMap((file) => parse(file, readFileSync(file, 'utf8')))
      .filter((d) => d.selector.split(',').some((part) => paintsRowFill(part.trim(), d.property)))
      .map((d) => `${d.path}:${d.line} ${d.selector}`)
    expect(found).toEqual([])
  })

  it('would catch a second row style', () => {
    expect(paintsRowFill('.list .item:hover', 'background')).toBe(true)
    expect(paintsRowFill('.entry[data-selected]', 'background-color')).toBe(true)
    expect(paintsRowFill('.walkRow[aria-current]:not([aria-current="false"])', 'background')).toBe(true)
    expect(paintsRowFill('.button:hover', 'background')).toBe(false)
  })
})

describe('the pointer', () => {
  it('is asked for in one way before a hover shows: a pointer that can hover, and a fine one', () => {
    const asked = cssFiles.flatMap((file) =>
      [...strip(readFileSync(file, 'utf8')).matchAll(/@media \(hover: hover\)[^{]*/g)].map((m) => `${file} ${m[0].trim()}`),
    )
    expect(asked.length).toBeGreaterThan(5)
    expect(asked.filter((text) => !text.endsWith('@media (hover: hover) and (pointer: fine)'))).toEqual([])
  })

  it('never makes a thing larger, heavier or somewhere else, nor gives it a shadow', () => {
    const found = cssFiles
      .flatMap((file) => parse(file, readFileSync(file, 'utf8')))
      // The thumb of a scrollbar grows inside its own track, as the system's does.
      .filter((d) => d.selector.split(/,(?![^(]*\))/).some((part) => /:hover[^\s>+~]*$/.test(part.trim()) && !/:active|scrollbar-thumb/.test(part)))
      .filter((d) => /^(?:width|height|inset|top|left|right|bottom|margin|padding|gap|font|scale|translate|transform|box-shadow|border-width)/.test(d.property))
      .map((d) => `${d.path}:${d.line} ${d.selector} { ${d.property}: ${d.value} }`)
    expect(found).toEqual([])
  })

  const MAP = /^src\/(?:canvas|whiteboard|status)\//
  const onMap = () => cssFiles.filter((file) => MAP.test(file)).flatMap((file) => parse(file, readFileSync(file, 'utf8')))

  it('lights the map from one place: what is pointed at is marked, and no style of the map asks for a hover itself', () => {
    const found = onMap().filter((d) => d.selector.replaceAll(":active:is(:hover, :where([data-input='key']) :focus-visible)", '').includes(':hover'))
    expect(found.map((d) => `${d.path}:${d.line} ${d.selector}`)).toEqual([])
  })

  it('gives what it points at on the map another color or edge, and never another width, size, weight or place', () => {
    // The name tag of a far tile (`.tip`) is a thing of its own that comes up beside the tile.
    const lit = onMap().filter((d) => /\[data-(?:pointed|joined)\]/.test(d.selector.replace(/:not\([^()]*\)/g, '')) && !d.selector.includes('.tip'))
    expect(lit.length).toBeGreaterThan(20)
    const found = lit.filter((d) =>
      /^(?:width|height|inset|top|left|right|bottom|margin|padding|gap|font|scale|translate|transform|stroke-width|border-width)/.test(d.property),
    )
    expect(found.map((d) => `${d.path}:${d.line} ${d.selector} { ${d.property}: ${d.value} }`)).toEqual([])
    // It comes and goes in one frame, so a pointer that crosses the map leaves no trail. The fill of a press and the width of
    // a chosen bundle may still ease on the same thing.
    const eased = lit.filter((d) => /^(?:transition|animation)/.test(d.property) && !['none', 'background-color', 'stroke-width'].includes(d.value))
    expect(eased.map((d) => `${d.path}:${d.line} ${d.selector} { ${d.property}: ${d.value} }`)).toEqual([])
  })

  it('shows an open hand only where the map itself moves: the Hand tool', () => {
    const hands = cssFiles
      .map((file) => ({ file, css: strip(readFileSync(file, 'utf8')) }))
      .filter((sheet) => /cursor:\s*grab\b/.test(sheet.css))
      .map((sheet) => sheet.file)
    expect(hands).toEqual(['src/canvas/Canvas.module.css'])
  })
})

describe('the control tokens', () => {
  const tokens = strip(readFileSync(resolve('src/styles/tokens.css'), 'utf8'))
  const coarse = tokens.slice(tokens.indexOf('@media (pointer: coarse)'))
  const fine = tokens.slice(0, tokens.indexOf('@media (pointer: coarse)'))
  const px = (css: string, name: string) => {
    const match = css.match(new RegExp(`${name}:\\s*(\\d+)px`))
    return match ? Number(match[1]) : undefined
  }

  it('defines every control token for a fine pointer', () => {
    for (const name of CONTROL_TOKENS) expect(px(fine, name), `${name} for a fine pointer`).toBeTypeOf('number')
  })

  it('defines every control token again for a coarse pointer, and never smaller', () => {
    for (const name of CONTROL_TOKENS) {
      expect(px(coarse, name), `${name} for a coarse pointer`).toBeTypeOf('number')
      expect(px(coarse, name)!).toBeGreaterThanOrEqual(px(fine, name)!)
    }
  })

  it('sets the control sizes of the button system: 24, 28, 32 with a fine pointer, and 32, 36, 44 with a coarse one', () => {
    expect(['--control-sm', '--control-md', '--control-lg'].map((name) => px(fine, name))).toEqual([24, 28, 32])
    expect(['--control-sm', '--control-md', '--control-lg'].map((name) => px(coarse, name))).toEqual([32, 36, 44])
  })

  it('sets the row sizes: 44 and 32 with a fine pointer, and 44 for both with a coarse one', () => {
    expect([px(fine, '--row'), px(fine, '--row-nav')]).toEqual([44, 32])
    // `--row` is 44 for every pointer, so the coarse block does not repeat it.
    expect([px(coarse, '--row') ?? px(fine, '--row'), px(coarse, '--row-nav')]).toEqual([44, 44])
  })

  it('has no row-sm or row-md token left', () => {
    expect(fine + coarse).not.toMatch(/--row-(?:sm|md)\b/)
  })

  it('makes the large control as tall as the coarse hit area, so the one main action needs no extra reach', () => {
    expect(px(coarse, '--hit')).toBe(44)
    expect(px(coarse, '--control-lg')).toBeGreaterThanOrEqual(px(coarse, '--hit')!)
  })

  it('defines the measure token', () => {
    expect(fine).toMatch(/--measure:\s*68ch/)
  })
})

describe('the buttons at rest', () => {
  const buttons = strip(readFileSync(resolve('src/app/buttons.module.css'), 'utf8'))
  const rule = (selector: string) => buttons.match(new RegExp(`(?:^|\\n)\\${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? ''

  it('draws the Send button as the standard button while there is nothing new to send', () => {
    expect(strip(readFileSync(resolve('src/app/SendMenu.module.css'), 'utf8'))).not.toMatch(/:not\(\[data-new\]\)/)
  })

  it('draws every button flat', () => {
    for (const flat of ['.button', '.primary', '.quiet', '.link']) expect(rule(flat), flat).not.toMatch(/box-shadow: (?!none)/)
  })

  it('shows the focus ring', () => {
    expect(buttons).toMatch(/\.button:focus-visible\s*\{\s*box-shadow:\s*var\(--ring\)/)
  })
})

describe('the focus ring', () => {
  it('is drawn only by a rule on :focus-visible, so the gate of the build holds every ring (scripts/lib/ringGate.ts)', () => {
    const declarations = cssFiles.flatMap((file) => parse(file, readFileSync(file, 'utf8')))
    const drawn = declarations.filter((d) => /var\(--(?:focus|ring)\)/.test(d.value) && !d.property.startsWith('--') && d.selector !== '::selection')
    expect(drawn.length).toBeGreaterThan(10)
    const loose = drawn.filter((d) => !d.selector.includes(':focus-visible'))
    expect(loose.map((d) => `${d.path}:${d.line} ${d.selector} { ${d.property}: ${d.value} }`)).toEqual([])
  })

  // The browser's own `:focus-visible` knows nothing of the gate: a script that follows the ring asks `ringsShow()`.
  it('is never asked of the browser by a script', () => {
    const scripts = filesUnder(['src']).filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
    expect(scripts.length).toBeGreaterThan(100)
    expect(scripts.filter((path) => /['"`][^'"`\n]*:focus-visible/.test(readFileSync(path, 'utf8')))).toEqual([])
  })
})

describe('surfaces that open at once', () => {
  const read = (file: string) => strip(readFileSync(resolve(process.cwd(), file), 'utf8'))

  it.each(['src/app/menu.module.css', 'src/app/OpenMenu.module.css', 'src/app/SendMenu.module.css', 'src/inspector/Picker.module.css'])(
    'leaves the motion of %s to the one rule in index.css that they all share',
    (file) => {
      expect(read(file)).not.toMatch(/transition|starting-style|ending-style/)
    },
  )

  it('has that rule, and a menu or popover leaves faster than it arrives', () => {
    const css = read('src/index.css')
    const from = css.indexOf(":is([role='menu'], [role='dialog'])[data-side]")
    expect(from).toBeGreaterThan(-1)
    const rule = css.slice(from, css.indexOf('@media', from))
    expect(rule).toMatch(/opacity var\(--dur-base\) var\(--ease-out\),\s*scale var\(--dur-base\) var\(--ease-out\)/)
    expect(rule).toMatch(/&\[data-ending-style\] \{\s*transition-duration: var\(--dur-quick\);\s*pointer-events: none;/)
  })

  it.each(['src/app/Modal.module.css', 'src/app/HowToDialog.module.css', 'src/app/ShortcutsDialog.module.css'])(
    'fades %s in by opacity only, with no scale',
    (file) => {
      const css = read(file)
      expect(css).not.toMatch(/scale\(/)
      expect(css).toMatch(/transition:\s*opacity var\(--dur-base\) var\(--ease-out\)/)
      // The ground behind the dialog fades in with it.
      expect(css).toMatch(/\.dialog::backdrop\s*\{[^}]*transition:\s*opacity var\(--dur-base\) var\(--ease-out\)/)
      expect(css).toMatch(/@starting-style\s*\{\s*\.dialog\[open\]::backdrop\s*\{\s*opacity:\s*0/)
    },
  )

  it('opens the command menu in one frame', () => {
    const css = read('src/commands/CommandMenu.module.css')
    expect(css).toMatch(/\.overlay\s*\{/)
    for (const rule of css.match(/\.(?:overlay|dialog)\s*\{[^}]*\}/g) ?? []) expect(rule).not.toMatch(/transition|animation/)
    expect(css).not.toMatch(/starting-style/)
  })

  it('counts the ground behind a dialog in the reduced motion rule', () => {
    const css = read('src/index.css')
    const rule = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(rule.slice(0, rule.indexOf('{', rule.indexOf('{') + 1))).toContain('*::backdrop')
  })

  it.each(['src/app/HelpMenu.tsx', 'src/app/SendMenu.tsx', 'src/app/OpenMenu.tsx'])(
    'opens the menu of %s 4px under its button, so it does not land on the top line of the page',
    (file) => {
      expect(readFileSync(resolve(process.cwd(), file), 'utf8').match(/sideOffset=\{\d+\}/g)).toEqual(['sideOffset={4}'])
    },
  )

  it.each(['src/app/menu.module.css', 'src/app/OpenMenu.module.css', 'src/app/SendMenu.module.css'])('lays the menu of %s over a notice', (file) => {
    // A menu is portaled to the end of the body, so it wins a tie with the notices, which come before it.
    const level = (path: string, selector: string) => Number(read(path).match(new RegExp(`^\\${selector} \\{[^}]*?z-index: (\\d+)`, 'm'))?.[1])
    expect(level(file, '.positioner')).toBeGreaterThanOrEqual(level('src/app/Shell.module.css', '.notices'))
  })

  it('makes the rows of a menu concentric with its box: 12px outside, 4px padding, 8px inside', () => {
    expect(read('src/app/OpenMenu.module.css')).toMatch(/\.panel\s*\{[^}]*--row-radius:\s*var\(--radius-sm\)/)
    for (const [path, selector] of [
      ['src/app/menu.module.css', '.popup'],
      ['src/app/OpenMenu.module.css', '.panel'],
    ] as const) {
      const rule = read(path).match(new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`))?.[1]
      expect(rule, path).toContain('border-radius: var(--radius-md)')
      expect(rule, path).toContain('padding: var(--space-1)')
    }
    // A row outside a menu keeps its own radius.
    expect(read('src/app/rows.module.css')).toMatch(/\.row\s*\{[^}]*border-radius:\s*var\(--row-radius, var\(--radius-sm\)\)/)
  })

  it('draws the path edge of a card after its selected edge, so a selected card on a walkthrough step keeps the path color', () => {
    const css = read('src/canvas/CardNode.module.css')
    expect(css.indexOf('.card[data-selected] {')).toBeGreaterThan(-1)
    expect(css.indexOf('.card[data-highlighted] {')).toBeGreaterThan(css.indexOf('.card[data-selected] {'))
  })

  it('has four times and two curves, and the flash of a new note', () => {
    const tokens = readFileSync(resolve('src/styles/tokens.css'), 'utf8')
    const first = (name: string) => new RegExp(`\\n\\s*${name}:\\s*([^;]+);`).exec(tokens)?.[1]
    expect(['press', 'quick', 'base', 'long', 'flash'].map((name) => first(`--dur-${name}`))).toEqual(['80ms', '120ms', '160ms', '220ms', '600ms'])
    expect(new Set([...tokens.matchAll(/(--(?:dur|ease|delay)-[a-z-]+):/g)].map(([, name]) => name)).size).toBe(7)
  })
})

describe('selection, tool switches and presses', () => {
  // What is chosen changes in one frame: no fade, no slide, no scale. A hover may still ease, and so may a press.
  const STATE = /\[(?:data-selected|aria-pressed|aria-current|aria-selected)(?:=[^\]]*)?\]/g
  const MOTION = /^(?:transition|animation)(?:-[a-z]+)?$/
  /** A selector without what it rules out: a rule for what is not chosen is not a rule for what is. */
  const positive = (selector: string) => selector.replace(/:not\([^()]*\)/g, '')
  const styleSheets = cssFiles.map((file) => ({ file, declarations: parse(file, readFileSync(file, 'utf8')) }))
  const all = styleSheets.flatMap(({ declarations }) => declarations)
  const at = (d: (typeof all)[number]) => `${d.path}:${d.line} ${d.selector} { ${d.property}: ${d.value} }`

  it('sets no transition and no animation on a rule for a selected, pressed or current state', () => {
    const found = all.filter(
      (d) => positive(d.selector).match(STATE) && !d.selector.includes(':active') && MOTION.test(d.property) && !/^(?:none|0m?s)$/.test(d.value),
    )
    expect(found.map(at)).toEqual([])
  })

  it('gives a rule for a press no transition of its own, only the time it takes to go down', () => {
    const found = all.filter(
      (d) => d.selector.includes(':active') && MOTION.test(d.property) && !(d.property === 'transition-duration' && d.value === 'var(--dur-press)'),
    )
    expect(found.map(at)).toEqual([])
  })

  it('writes every press so that it lets go when the pointer slides off, and Space shows it too', () => {
    // A scroll bar's thumb is no control of the app, and is held while it is dragged, wherever the pointer goes.
    const PRESS = ":active:is(:hover, :where([data-input='key']) :focus-visible)"
    const found = all.filter((d) => {
      const rest = positive(d.selector.replaceAll(PRESS, ''))
      return rest.split(/,(?![^(]*\))/).some((part) => !part.includes('::-webkit-scrollbar') && part.includes(':active'))
    })
    expect(found.map(at)).toEqual([])
  })

  /** The properties a transition names, `all` included. */
  const eased = (value: string) => value.split(/,(?![^(]*\))/).map((part) => part.trim().split(/\s+/)[0]!)
  const covers = (transitioned: string, changed: string) =>
    transitioned === 'all' || transitioned === changed || changed.startsWith(`${transitioned}-`) || transitioned.startsWith(`${changed}-`)

  const easedStates = () =>
    styleSheets.flatMap(({ file, declarations }) => {
      const rules = new Map<string, typeof declarations>()
      for (const d of declarations) rules.set(d.selector.replace(/\s+/g, ' '), [...(rules.get(d.selector.replace(/\s+/g, ' ')) ?? []), d])
      return [...rules].flatMap(([selector, own]) => {
        if (selector.includes(':active') || !positive(selector).match(STATE) || own.some((d) => d.property === 'transition' && d.value === 'none')) return []
        const atRest = rules.get(selector.replace(STATE, '')) ?? []
        const changed = own.map((d) => d.property)
        const moving = atRest
          .filter((d) => d.property === 'transition' || d.property === 'transition-property')
          .flatMap((d) => eased(d.value))
          .filter((name) => changed.some((property) => covers(name, property)))
        return moving.length > 0 ? [`${file} ${selector}`] : []
      })
    })

  it('runs no transition of the rule at rest when a state changes the same property', () => {
    expect(easedStates()).toEqual([])
  })

  it('reads a transition list with a timing function in it, and a shorthand that holds the property', () => {
    expect(eased('opacity 120ms var(--ease-out), border-color var(--dur-quick) cubic-bezier(0.2, 0, 0, 1)')).toEqual(['opacity', 'border-color'])
    expect(covers('background-color', 'background')).toBe(true)
    expect(covers('all', 'color')).toBe(true)
    expect(covers('color', 'background-color')).toBe(false)
  })
})
