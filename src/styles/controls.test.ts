import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import baseline from './controls.baseline.json'
import { parse } from '../../scripts/lib/css.ts'

/*
 * One file owns each kind of control: buttons, list rows, and the segmented control. Every other style sheet reaches
 * them through a shared class. This ratchet counts what is left by hand, and each change that adopts the shared
 * classes lowers the numbers in controls.baseline.json. A count may fall; it must not rise.
 */
const ROOT = resolve(process.cwd(), 'src')
const OWNERS = ['src/app/buttons.module.css', 'src/app/rows.module.css', 'src/app/Segmented.module.css']
const CONTROL_TOKENS = ['--control-sm', '--control-md', '--control-lg'] as const

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return cssFiles(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** Every style sheet in src except the three that own a kind of control, with comments removed. */
const sheets = cssFiles(ROOT)
  .map((path) => ({ file: relative(process.cwd(), path), css: strip(readFileSync(path, 'utf8')) }))
  .filter((sheet) => !OWNERS.includes(sheet.file))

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
    const present = cssFiles(ROOT).map((path) => relative(process.cwd(), path))
    for (const owner of OWNERS) expect(present, `${owner} is missing`).toContain(owner)
  })

  it('ensures shared row classes have no hover-in transition delay', () => {
    const rowsCss = strip(readFileSync(resolve(ROOT, 'app/rows.module.css'), 'utf8'))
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
    const found = cssFiles(ROOT)
      .map((path) => relative(process.cwd(), path))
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
  it('shows an open hand only where the map itself moves: the Hand tool', () => {
    const hands = cssFiles(ROOT)
      .map((path) => ({ file: relative(process.cwd(), path), css: strip(readFileSync(path, 'utf8')) }))
      .filter((sheet) => /cursor:\s*grab\b/.test(sheet.css))
      .map((sheet) => sheet.file)
    expect(hands).toEqual(['src/canvas/Canvas.module.css'])
  })
})

describe('the control tokens', () => {
  const tokens = strip(readFileSync(resolve(ROOT, 'styles/tokens.css'), 'utf8'))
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

  it('defines the measure token, and one tracking for every size', () => {
    expect(fine).toMatch(/--measure:\s*68ch/)
    expect(fine).toMatch(/--tracking:\s*-0\.15px/)
  })
})

describe('the buttons at rest', () => {
  const buttons = strip(readFileSync(resolve(ROOT, 'app/buttons.module.css'), 'utf8'))
  const rule = (selector: string) => buttons.match(new RegExp(`(?:^|\\n)\\${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? ''

  it('draws the Send button as the standard button while there is nothing new to send', () => {
    expect(strip(readFileSync(resolve(ROOT, 'app/SendMenu.module.css'), 'utf8'))).not.toMatch(/:not\(\[data-new\]\)/)
  })

  it('draws a button with a ground with square corners of 8px and an edge, and every button flat', () => {
    expect(rule('.button')).toContain('border-radius: var(--radius-sm)')
    expect(rule('.button')).toContain('border: 1px solid var(--border)')
    for (const flat of ['.button', '.primary', '.quiet', '.link']) expect(rule(flat), flat).not.toMatch(/box-shadow: (?!none)/)
  })

  it('shows the focus ring', () => {
    expect(buttons).toMatch(/\.button:focus-visible\s*\{\s*box-shadow:\s*var\(--ring\)/)
  })
})

describe('surfaces that open at once', () => {
  const read = (file: string) => strip(readFileSync(resolve(process.cwd(), file), 'utf8'))

  it.each([
    'src/app/menu.module.css',
    'src/app/OpenMenu.module.css',
    'src/app/SendMenu.module.css',
    'src/inspector/Picker.module.css',
    'src/status/StatusKey.module.css',
  ])('gives %s no open or close animation', (file) => {
    expect(read(file)).not.toMatch(/transition|starting-style|ending-style/)
  })

  it.each(['src/app/Modal.module.css', 'src/app/HowToDialog.module.css', 'src/app/ShortcutsDialog.module.css'])(
    'fades %s in by opacity only, with no scale',
    (file) => {
      const css = read(file)
      expect(css).not.toMatch(/scale\(/)
      expect(css).toMatch(/transition:\s*opacity var\(--dur-dialog\) var\(--ease-out\)/)
      // The ground behind the dialog fades in with it.
      expect(css).toMatch(/\.dialog::backdrop\s*\{[^}]*transition:\s*opacity var\(--dur-dialog\) var\(--ease-out\)/)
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

  it('takes the duration of every hover color change from one token', () => {
    const tokens = readFileSync(resolve(ROOT, 'styles/tokens.css'), 'utf8')
    expect(tokens).toMatch(/--dur-hover:\s*120ms/)
    expect(tokens).toMatch(/--dur-dialog:\s*140ms/)
  })
})

describe('selection, tool switches and presses', () => {
  // They change in one frame: no fade, no slide, no scale. A hover may still ease.
  const STATE = /\[(?:data-selected|aria-pressed|aria-current|aria-selected)(?:=[^\]]*)?\]|:active/g
  const MOTION = /^(?:transition|animation)(?:-[a-z]+)?$/
  const styleSheets = cssFiles(ROOT)
    .map((path) => relative(process.cwd(), path))
    .map((file) => ({ file, declarations: parse(file, readFileSync(file, 'utf8')) }))

  it('sets no transition and no animation on a rule for a selected, pressed, current or active state', () => {
    const found = styleSheets.flatMap(({ declarations }) =>
      declarations
        .filter((d) => d.selector.match(STATE) && MOTION.test(d.property) && !/^(?:none|0m?s)$/.test(d.value))
        .map((d) => `${d.path}:${d.line} ${d.selector} { ${d.property}: ${d.value} }`),
    )
    expect(found).toEqual([])
  })

  // A transition on the rule at rest also runs when the state rule changes the same property. These do today; each is named, and
  // the list can only shrink.
  const EASED_STATES: Record<string, string> = {
    'src/canvas/CardNode.module.css .card[data-selected]': 'the edge of a card eases to the selected ink, with the hover of its edge',
    'src/canvas/RelationshipEdge.module.css .pill[data-selected]': 'the words of a line ease to the selected ink, with their hover',
  }

  /** The properties a transition names, `all` included. */
  const eased = (value: string) => value.split(/,(?![^(]*\))/).map((part) => part.trim().split(/\s+/)[0]!)
  const covers = (transitioned: string, changed: string) =>
    transitioned === 'all' || transitioned === changed || changed.startsWith(`${transitioned}-`) || transitioned.startsWith(`${changed}-`)

  const easedStates = () =>
    styleSheets.flatMap(({ file, declarations }) => {
      const rules = new Map<string, typeof declarations>()
      for (const d of declarations) rules.set(d.selector.replace(/\s+/g, ' '), [...(rules.get(d.selector.replace(/\s+/g, ' ')) ?? []), d])
      return [...rules].flatMap(([selector, own]) => {
        if (!selector.match(STATE) || own.some((d) => d.property === 'transition' && d.value === 'none')) return []
        const atRest = rules.get(selector.replace(STATE, '').replace(/:not\(\s*\)/g, '')) ?? []
        const changed = own.map((d) => d.property)
        const moving = atRest
          .filter((d) => d.property === 'transition' || d.property === 'transition-property')
          .flatMap((d) => eased(d.value))
          .filter((name) => changed.some((property) => covers(name, property)))
        return moving.length > 0 ? [`${file} ${selector}`] : []
      })
    })

  it('runs no transition of the rule at rest when a state changes the same property, but the named ones', () => {
    const found = easedStates()
    expect(found.filter((key) => !(key in EASED_STATES)).map((key) => `${key} eases into its state`)).toEqual([])
    expect(
      Object.keys(EASED_STATES)
        .filter((key) => !found.includes(key))
        .map((key) => `${key} no longer eases: remove it from the list`),
    ).toEqual([])
  })

  it('reads a transition list with a timing function in it, and a shorthand that holds the property', () => {
    expect(eased('opacity 120ms var(--ease-out), border-color var(--dur-hover) cubic-bezier(0.2, 0, 0, 1)')).toEqual(['opacity', 'border-color'])
    expect(covers('background-color', 'background')).toBe(true)
    expect(covers('all', 'color')).toBe(true)
    expect(covers('color', 'background-color')).toBe(false)
  })
})
