import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseColor, type Rgba } from '../../scripts/lib/color.ts'

const TOKENS_PATH = resolve(process.cwd(), 'src/styles/tokens.css')
// Comments are stripped so a note that names an old value or a brace cannot change what the tests read.
const tokensCss = readFileSync(TOKENS_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1,
  }
}

function srgbToLinear(channel: number): number {
  const s = channel / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(color: Rgba): number {
  return 0.2126 * srgbToLinear(color.r) + 0.7152 * srgbToLinear(color.g) + 0.0722 * srgbToLinear(color.b)
}

function contrastRatio(a: Rgba, b: Rgba): number {
  const l1 = relativeLuminance(a)
  const l2 = relativeLuminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function rgbToOklch(color: Rgba): { L: number; C: number; H: number } {
  const lr = srgbToLinear(color.r)
  const lg = srgbToLinear(color.g)
  const lb = srgbToLinear(color.b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const C = Math.hypot(a, b)
  let H = (Math.atan2(b, a) * 180) / Math.PI
  if (H < 0) H += 360
  return { L, C, H }
}

const toLab = (color: Rgba) => {
  const { L, C, H } = rgbToOklch(color)
  return [L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)] as const
}

/** How far two colors are from each other, in OKLab, times 100. */
function distance(a: Rgba, b: Rgba): number {
  const [x, y] = [toLab(a), toLab(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 100
}

/** The `:root` block that holds the colors. */
const colors = [...tokensCss.matchAll(/:root\s*\{([^}]*)\}/g)].map((match) => match[1]!).find((body) => body.includes('--bg:')) ?? ''
const declared = new Map([...colors.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]))

function token(name: string): string {
  const value = declared.get(name)
  if (!value) throw new Error(`Missing token ${name}`)
  return value
}

function readSource(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

/** The token a component's rule paints a property with, as in `border: 1px solid var(--border);`. The rule is found by its first selector line. */
function paintedWith(path: string, selector: string, property: string): string {
  const css = `\n${readSource(path)}`
  const start = css.indexOf(`\n${selector}`)
  if (start === -1) throw new Error(`Missing rule ${selector} in ${path}`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  const declaration = body.match(new RegExp(`(?:^|;|\\n)\\s*${property}\\s*:[^;]*?var\\((--[a-z0-9-]+)\\)`))
  if (!declaration?.[1]) throw new Error(`No ${property} token in ${selector} in ${path}`)
  return declaration[1]
}

/** An alpha fill or a line laid over a ground, as the page paints it. */
function over(name: string, ground: Rgba): Rgba {
  return composite(parseColor(token(name)), ground)
}

const groupMarks = ['--group-mark-1', '--group-mark-2', '--group-mark-3', '--group-mark-4'] as const
const groupLines = ['--group-line-1', '--group-line-2', '--group-line-3', '--group-line-4'] as const

/** The ground of every group box over the canvas, and of two boxes over each other: the grounds that text, marks and lines meet on the map. */
function areas(): Array<[string, Rgba]> {
  const one = over('--area', parseColor(token('--bg')))
  return [
    ['--area over --bg', one],
    ['two --area over --bg', over('--area', one)],
  ]
}

describe('the surfaces', () => {
  const grounds = ['--bg', '--panel', '--frame', '--raised'] as const

  it('keeps every surface, line and text one cool gray, or white or black at an alpha', () => {
    const names = [
      ...grounds,
      ...['--hover', '--active', '--border', '--border-strong', '--card-edge', '--line', '--scrim', '--area', '--area-lift'],
      ...['--fg', '--fg-2', '--fg-3', '--fg-4', '--icon'],
      ...['--accent', '--accent-fill', '--accent-text', '--accent-tint', '--on-accent', '--thumb', '--thumb-on', '--thumb-grab', '--removed'],
    ]
    for (const name of names) {
      const [, chroma, hue] = /^oklch\([\d.]+ ([\d.]+) ([\d.]+)/.exec(token(name)) ?? []
      expect(Number(chroma), `${name} chroma`).toBeLessThanOrEqual(0.006)
      if (Number(chroma) > 0) expect(hue, `${name} hue`).toBe('270')
    }
  })

  it('steps up from the canvas to the bar and the sidebar, and to the cards, and is never pure black', () => {
    const L = (name: string) => rgbToOklch(parseColor(token(name))).L
    expect(token('--frame')).toBe(token('--panel'))
    expect(L('--bg')).toBeGreaterThanOrEqual(0.19)
    expect(L('--panel') - L('--bg')).toBeGreaterThanOrEqual(0.015)
    expect(L('--raised') - L('--panel')).toBeGreaterThanOrEqual(0.025)
  })

  it('draws the card edge at 3:1 against the card, the canvas and the box of every group', () => {
    const failures: string[] = []
    const edge = parseColor(token('--card-edge'))
    const under: Array<[string, Rgba]> = [['--raised', parseColor(token('--raised'))], ['--bg', parseColor(token('--bg'))], ...areas()]
    for (const [name, base] of under) {
      const ratio = contrastRatio(composite(edge, base), base)
      if (ratio < 3) failures.push(`--card-edge on ${name} is ${ratio.toFixed(2)}`)
    }
    expect(failures).toEqual([])
  })

  it('draws one flat shell: a hairline under the bar and beside the sidebar, and no margin, corner or shadow', () => {
    const shell = readSource('src/app/Shell.module.css')
    expect(shell).toMatch(/\n\.main \{[^}]*border-top: 1px solid var\(--border\)/)
    expect(shell.match(/\n\.main \{([^}]*)\}/)?.[1]).not.toMatch(/padding/)
    expect(shell.match(/\n\.panel \{([^}]*)\}/)?.[1]).not.toMatch(/border|shadow/)
  })

  it('shows a group box, a hover, and a press as a step of their own on the ground under them', () => {
    const L = (color: Rgba) => rgbToOklch(color).L
    const bg = parseColor(token('--bg'))
    for (const [name, box] of areas()) expect(Math.abs(L(bg) - L(box)), name).toBeGreaterThanOrEqual(0.017)
    for (const surface of grounds) {
      const base = parseColor(token(surface))
      const hover = composite(parseColor(token('--hover')), base)
      const active = composite(parseColor(token('--active')), base)
      expect(Math.abs(L(base) - L(hover)), `${surface} hover`).toBeGreaterThanOrEqual(0.022)
      expect(Math.abs(L(hover) - L(active)), `${surface} press`).toBeGreaterThanOrEqual(0.015)
    }
  })
})

describe('accent', () => {
  it('is ink: the accent, its fill and its words are the text color, and never a hue', () => {
    for (const name of ['--accent', '--accent-fill', '--accent-text', '--line-strong']) expect(token(name), name).toBe(token('--fg'))
  })

  it('rings what has the focus in the blue of the user, so the ring never reads as a selection', () => {
    expect(token('--focus')).toBe(token('--yours'))
  })

  it('gives a filled button a focus ring that stands off by a gap, so an ink ring never joins an ink fill', () => {
    const css = readSource('src/app/buttons.module.css')
    const rule = css.match(/\.primary:focus-visible \{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toContain('outline: var(--ring-width) solid var(--focus)')
    expect(rule).toContain('outline-offset: var(--ring-gap)')
  })

  it('keeps the top bar on text tiers 1 and 2, because a pressed control there must hold 4.5:1; only the shortcut hint and the slash are tier 3', () => {
    const hints = /\n\.(keys|slash) \{[^}]*\}/g
    const css = readSource('src/app/TopBar.module.css').replace(hints, '')
    expect([...readSource('src/app/TopBar.module.css').matchAll(hints)].length).toBe(2)
    expect(css).not.toContain('var(--fg-3)')
    expect(css).not.toContain('var(--fg-4)')
  })

  it('keeps a selected row apart from a hovered row and from the ground: its fill is at least twice the hover fill', () => {
    const selected = parseColor(token('--accent-tint'))
    const hover = parseColor(token('--hover'))
    expect(selected.a / hover.a).toBeGreaterThanOrEqual(2)
    for (const ground of ['--bg', '--panel', '--raised']) {
      const g = parseColor(token(ground))
      expect(contrastRatio(composite(selected, g), composite(hover, g)), ground).toBeGreaterThanOrEqual(1.065)
      expect(contrastRatio(composite(selected, g), g), ground).toBeGreaterThanOrEqual(1.13)
    }
  })

  it('keeps the signal colors in one lightness family, so they read as one set', () => {
    const L = ['--yours', '--attention', '--success', '--warning'].map((name) => rgbToOklch(parseColor(token(name))).L)
    // Yellow and amber are the lightest: a darker yellow is a brown.
    expect(Math.max(...L) - Math.min(...L)).toBeLessThanOrEqual(0.105)
  })

  it('keeps the ground of a box without a hue: white at a small alpha, and a card a step above the box it is in', () => {
    const area = parseColor(token('--area'))
    expect(area.a).toBeLessThanOrEqual(0.05)
    expect([area.r, area.g, area.b]).toEqual([255, 255, 255])
    const L = (color: Rgba) => rgbToOklch(color).L
    const failures: string[] = []
    // A card sits in one box; where two boxes overlap, the card edge still holds 3:1 (see the tests on the grounds).
    const [name, box] = areas()[0]!
    const step = L(parseColor(token('--raised'))) - L(box)
    if (step < 0.03) failures.push(`--raised over ${name}: ${step.toFixed(3)}`)
    expect(failures).toEqual([])
  })

  it('fills no area with a group token: a group token fills only the marker', () => {
    const found: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`
        if (entry.isDirectory()) walk(path)
        else if (
          /\.(css|ts|tsx)$/.test(entry.name) &&
          !/\.test\.tsx?$/.test(entry.name) &&
          path !== 'src/styles/tokens.css' &&
          path !== 'src/app/GroupDot.module.css'
        ) {
          for (const [, property, value] of readSource(path)
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .matchAll(/(?<![-\w])(background(?:-color|-image)?|fill)\s*:\s*([^;}\n]+)/g))
            if (/--group-/.test(value!)) found.push(`${path}: ${property}: ${value!.trim()}`)
        }
      }
    }
    walk('src')
    expect(found).toEqual([])
  })

  it('draws no halo: a selected or lit card is an edge, never a glow', () => {
    const css = readSource('src/canvas/CardNode.module.css')
    for (const selector of ['.card[data-highlighted] {', '.card[data-selected] {']) {
      const rule = css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)))
      expect(rule, selector).toMatch(/box-shadow: 0 0 0 1px var\(--(accent|line-strong)\);/)
    }
    expect(readSource('src/canvas/emphasis.ts')).not.toContain('box-shadow')
  })

  it('holds 3:1 as a selection edge and as a focus ring on every ground a card or a control sits on', () => {
    const failures: string[] = []
    const grounds: Array<[string, Rgba]> = [
      ['--bg', parseColor(token('--bg'))],
      ['--panel', parseColor(token('--panel'))],
      ['--frame', parseColor(token('--frame'))],
      ...areas(),
    ]
    for (const [name, ground] of grounds) {
      const edge = contrastRatio(parseColor(token('--accent')), ground)
      if (edge < 3) failures.push(`--accent on ${name} (${edge.toFixed(2)}:1)`)
      const ring = contrastRatio(composite(parseColor(token('--focus')), ground), ground)
      if (ring < 3) failures.push(`--focus on ${name} (${ring.toFixed(2)}:1)`)
    }
    const raised = parseColor(token('--raised'))
    const ring = contrastRatio(composite(parseColor(token('--focus')), raised), raised)
    if (ring < 3) failures.push(`--focus on --raised (${ring.toFixed(2)}:1)`)
    expect(failures).toEqual([])
  })

  it('keeps every line at 3:1 on the ground, on a card, and on the box of every group, one or two', () => {
    const failures: string[] = []
    const bg = parseColor(token('--bg'))
    const grounds: [string, Rgba][] = [
      ['--bg', bg],
      ['--raised', parseColor(token('--raised'))],
    ]
    grounds.push(...areas())
    // A line at rest, the lit line of a group, the path of a walkthrough, the user's line, and the lit line to a part with no group.
    for (const name of ['--line', ...groupLines, '--line-strong', '--yours-ink', '--fg'])
      for (const [ground, color] of grounds) {
        const ratio = contrastRatio(parseColor(token(name)), color)
        if (ratio < 3) failures.push(`${name} on ${ground}: ${ratio.toFixed(2)}`)
      }
    expect(failures).toEqual([])
  })

  it('never gives a group the color of the user, of the path, of a state or of danger, as a mark or as a line', () => {
    const failures: string[] = []
    // A lime group and a yellow warning, or a teal one and a green success, are close in hue: their marks are a small disc beside a name,
    // and those states carry a glyph and a word.
    const limits = { '--yours': 7.9, '--attention': 7.9, '--line-strong': 7.9, '--danger': 7.9, '--warning': 5.5, '--success': 5.5 }
    for (const name of [...groupMarks, ...groupLines]) {
      const color = parseColor(token(name))
      for (const [other, limit] of Object.entries(limits)) {
        const apart = distance(color, parseColor(token(other)))
        if (apart < limit) failures.push(`${name} and ${other} (${apart.toFixed(1)}, at least ${limit})`)
      }
    }
    expect(failures).toEqual([])
  })

  it('gives each group one hue of its own: violet, teal, pink, lime, at least 45 degrees apart', () => {
    const wanted = [293, 185, 350, 130]
    for (const [i, expected] of wanted.entries())
      for (const name of [groupMarks[i]!, groupLines[i]!]) expect(Math.abs(rgbToOklch(parseColor(token(name))).H - expected), name).toBeLessThanOrEqual(8)
    for (let i = 0; i < wanted.length; i++)
      for (let j = i + 1; j < wanted.length; j++) {
        const gap = Math.abs(wanted[i]! - wanted[j]!)
        expect(Math.min(gap, 360 - gap), `hue ${i + 1} and ${j + 1}`).toBeGreaterThanOrEqual(45)
      }
  })
})

describe('the blue of the user', () => {
  it('keeps --yours in its blue hue, with enough chroma to read as a color', () => {
    const yours = rgbToOklch(parseColor(token('--yours')))
    expect(yours.H).toBeGreaterThanOrEqual(235)
    expect(yours.H).toBeLessThanOrEqual(255)
    expect(yours.C).toBeGreaterThanOrEqual(0.07)
    expect(yours.C).toBeLessThanOrEqual(0.175)
  })

  it('keeps --yours-text and --yours-ink in the same blue hue range', () => {
    const yoursText = rgbToOklch(parseColor(token('--yours-text')))
    const yoursInk = rgbToOklch(parseColor(token('--yours-ink')))

    expect(yoursText.H).toBeGreaterThanOrEqual(235)
    expect(yoursText.H).toBeLessThanOrEqual(255)
    expect(yoursInk.H).toBeGreaterThanOrEqual(235)
    expect(yoursInk.H).toBeLessThanOrEqual(255)
  })
})

describe('contrast matrix', () => {
  // Every token that a style sheet paints words with.
  const textTokens = ['--fg', '--fg-2', '--fg-3', '--accent-text', '--yours-text', '--attention-text', '--success-text', '--warning-text', '--danger'] as const
  const surfaces = ['--bg', '--panel', '--frame', '--raised'] as const
  // At rest, under the pointer, pressed, and chosen.
  const fills = [null, '--hover', '--active', '--accent-tint'] as const

  const expectReadable = (pairs: Array<[string, string, Rgba]>) =>
    expect(
      pairs.flatMap(([ink, where, ground]) => {
        const ratio = contrastRatio(parseColor(token(ink)), ground)
        return ratio < 4.5 ? [`${ink} on ${where} (${ratio.toFixed(2)}:1)`] : []
      }),
    ).toEqual([])

  const on = (inks: readonly string[], where: string, ground: Rgba) => inks.map((ink): [string, string, Rgba] => [ink, where, ground])

  it('passes 4.5:1 for every text token on every surface, at rest, hovered, pressed and chosen', () => {
    expectReadable(
      surfaces.flatMap((surface) =>
        fills.flatMap((fill) => {
          const base = parseColor(token(surface))
          return on(textTokens, fill ? `${surface}+${fill}` : surface, fill ? over(fill, base) : base)
        }),
      ),
    )
  })

  it('passes 4.5:1 for every text token on a tint that sits on a hovered or a pressed surface', () => {
    // The chosen fill takes the place of the hover and press fill, and no tinted row sits on the top bar.
    expectReadable(
      (['--bg', '--panel', '--raised'] as const).flatMap((surface) =>
        (['--hover', '--active'] as const).flatMap((fill) =>
          (['--yours-tint', '--danger-tint'] as const).flatMap((tint) =>
            on(textTokens, `${surface}+${fill}+${tint}`, over(tint, over(fill, parseColor(token(surface))))),
          ),
        ),
      ),
    )
  })

  it('passes 4.5:1 for every text token on a group box and on two boxes over each other', () => {
    expectReadable(areas().flatMap(([name, ground]) => on(textTokens, name, ground)))
  })

  it('passes 4.5:1 on the tints: a note of the user just added, and a button that removes, hovered', () => {
    const tint = parseColor(token('--yours-tint'))
    const note = { ...tint, a: 0 }
    const panel = parseColor(token('--panel'))
    expect(readSource('src/inspector/notes.module.css')).toContain('background: var(--yours-tint);')
    expect(readSource('src/inspector/view.module.css')).toContain('background: var(--danger-tint);')
    expectReadable([
      // The words, the time and the state of a note. Its buttons turn to ink under the pointer.
      ...surfaces.flatMap((surface) => on(textTokens, `${surface}+note`, composite(note, parseColor(token(surface))))),
      ...on(['--fg', '--fg-2', '--yours-text'], 'a note just added', composite(tint, panel)),
      ...on(['--fg'], 'a button on a note, hovered', over('--hover', composite(note, panel))),
      ...on(['--fg'], 'a button on a note, pressed', over('--active', composite(note, panel))),
      ...surfaces.flatMap((surface) => on(['--danger', '--fg'], `${surface}+--danger-tint`, over('--danger-tint', parseColor(token(surface))))),
    ])
  })

  it('passes 4.5:1 on the fills: the filled button, the button that deletes, the hovered button and the far view', () => {
    const bg = parseColor(token('--bg'))
    const fill = parseColor(token('--accent-fill'))
    const danger = parseColor(token('--danger-fill'))
    const raised = parseColor(token('--raised'))
    const ink = parseColor(token('--fg'))
    expect(readSource('src/app/buttons.module.css')).toContain('background: color-mix(in srgb, var(--raised), var(--fg) 5%);')
    expect(readSource('src/app/Modal.module.css')).toContain('background: color-mix(in srgb, var(--danger-fill), black 8%);')
    expect(readSource('src/canvas/emphasis.ts')).toContain('background: color-mix(in srgb, var(--accent) 30%, var(--bg));')
    expectReadable([
      // The filled button and the count on it: at rest, hovered and pressed.
      ...[1, 0.88, 0.8, 0.78].flatMap((a) => on(['--on-accent'], `--accent-fill at ${a}`, composite({ ...fill, a }, bg))),
      ...on(['--on-danger'], '--danger-fill', danger),
      ...on(['--on-danger'], '--danger-fill, hovered', composite({ r: 0, g: 0, b: 0, a: 0.08 }, danger)),
      ...on(['--fg'], 'a hovered button', composite({ ...ink, a: 0.05 }, raised)),
      // A tile that a row of the sidebar points at, in the far view, keeps its name.
      ...on(['--fg'], 'a far tile pointed at', composite({ ...parseColor(token('--accent')), a: 0.3 }, bg)),
    ])
  })

  it('shows a far tile on its box by a step of at least 0.06 in lightness', () => {
    expect(tokensCss).toContain('--tile: color-mix(in srgb, var(--fg) 17%, var(--bg));')
    const mix = (a: Rgba, b: Rgba, share: number): Rgba => ({
      r: a.r * share + b.r * (1 - share),
      g: a.g * share + b.g * (1 - share),
      b: a.b * share + b.b * (1 - share),
      a: 1,
    })
    const tile = mix(parseColor(token('--fg')), parseColor(token('--bg')), 0.17)
    for (const [name, box] of areas()) expect(rgbToOklch(tile).L - rgbToOklch(box).L, `tile on ${name}`).toBeGreaterThanOrEqual(0.06)
  })

  it('keeps the user color at 3:1 on every ground where marks and icons sit', () => {
    const yours = parseColor(token('--yours'))
    const grounds: Array<[string, Rgba]> = [
      ['--bg', parseColor(token('--bg'))],
      ['--panel', parseColor(token('--panel'))],
      ['--raised', parseColor(token('--raised'))],
      ...areas(),
    ]
    const failures = grounds
      .map(([name, ground]) => [name, contrastRatio(yours, ground)] as const)
      .filter(([, ratio]) => ratio < 3)
      .map(([name, ratio]) => `--yours on ${name} (${ratio.toFixed(2)}:1)`)
    expect(failures).toEqual([])
  })

  it('passes contrast for the graphics of the user', () => {
    const yoursInk = parseColor(token('--yours-ink'))
    expect(contrastRatio(yoursInk, parseColor(token('--panel')))).toBeGreaterThanOrEqual(3.5)
    expect(contrastRatio(yoursInk, parseColor(token('--bg')))).toBeGreaterThanOrEqual(3.5)
    expect(contrastRatio(yoursInk, parseColor(token('--raised')))).toBeGreaterThanOrEqual(3.5)

    const yours = parseColor(token('--yours'))
    expect(contrastRatio(yours, parseColor(token('--raised')))).toBeGreaterThanOrEqual(3.0)
  })

  describe('faded line labels', () => {
    // A faded label keeps its cutout and steps back only by the color of its words: the label ink at `--faded-label`
    // over the cutout. The cutout is the map color with the group boxes under the label painted again on it,
    // so it is the ground, one box ground, or two overlapping ones.
    const inks = ['--fg-2'] as const
    const grounds = (): Array<[string, Rgba]> => [['--bg', parseColor(token('--bg'))], ...areas()]

    function faded(ink: string, under: Rgba): Rgba {
      const share = Number.parseFloat(token('--faded-label')) / 100
      return composite({ ...parseColor(token(ink)), a: share }, under)
    }

    it('passes 4.5:1 on the ground and on one box and two boxes over each other', () => {
      const failures: string[] = []
      for (const [name, under] of grounds()) {
        for (const ink of inks) {
          const ratio = contrastRatio(faded(ink, under), under)
          if (ratio < 4.5) failures.push(`${ink} at --faded-label on ${name} (${ratio.toFixed(2)}:1)`)
        }
      }
      expect(failures).toEqual([])
    })

    it('stays clearly behind the labels a walkthrough lights, which use --fg', () => {
      expect(Number.parseFloat(token('--faded-label'))).toBeLessThan(100)
      for (const [, under] of grounds()) {
        const lit = contrastRatio(parseColor(token('--fg')), under)
        const dimmed = contrastRatio(faded('--fg-2', under), under)
        expect(lit / dimmed).toBeGreaterThanOrEqual(1.75)
      }
    })

    it('models what the map draws: the label ink at --faded-label on a cutout of the ground and --area boxes', () => {
      const css = readFileSync(resolve(process.cwd(), 'src/canvas/RelationshipEdge.module.css'), 'utf8')
      const rule = (selector: string) => {
        const start = css.indexOf(`${selector} {`)
        if (start === -1) throw new Error(`Missing rule ${selector}`)
        return css.slice(start, css.indexOf('}', start))
      }
      expect(rule('.pill[data-dimmed]')).toContain('color: color-mix(in srgb, var(--fg-2) var(--faded-label), transparent);')
      expect(rule('.backdrop')).toContain('background: var(--bg);')
      // Two tints over each other are two boxes over each other.
      expect(rule('.tint')).toContain('background: var(--area);')
      const emphasis = readFileSync(resolve(process.cwd(), 'src/canvas/emphasis.ts'), 'utf8')
      expect(emphasis).toContain('color: color-mix(in srgb, var(--fg-2) var(--faded-label), transparent);')
    })
  })

  it('keeps the values of the grounds and of the blue', () => {
    expect(token('--bg')).toBe('oklch(0.19 0.004 270)')
    expect(token('--panel')).toBe('oklch(0.215 0.004 270)')
    expect(token('--frame')).toBe('oklch(0.215 0.004 270)')
    expect(token('--raised')).toBe('oklch(0.262 0.004 270)')
    for (const name of ['--yours', '--yours-text', '--yours-ink', '--focus']) expect(token(name), name).toBe('oklch(0.78 0.11 245)')
  })

  it('paints every input and textarea placeholder with --fg-3 so it clears 4.5:1', () => {
    const cssFiles: string[] = []
    const collect = (dir: string) => {
      for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`
        if (entry.isDirectory()) collect(path)
        else if (entry.name.endsWith('.css')) cssFiles.push(path)
      }
    }
    collect('src')
    const failures: string[] = []
    for (const path of cssFiles) {
      const css = readSource(path).replace(/\/\*[\s\S]*?\*\//g, '')
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = match[1]!.trim()
        const body = match[2]!
        if (!selector.includes('::placeholder')) continue
        const color = body.match(/color:\s*var\((--[a-z0-9-]+)\)/)?.[1]
        if (color !== '--fg-3') failures.push(`${path}: ${selector} uses ${color ?? 'no token'}`)
      }
    }
    expect(cssFiles.length).toBeGreaterThan(0)
    expect(failures).toEqual([])
  })
})

describe('grounds, wells, fields, and tracks', () => {
  it('paints a prompt well that reads as a well on the dialog or popover around it', () => {
    const wells = [
      paintedWith('src/app/HowToDialog.module.css', '.prompt {', 'background'),
      paintedWith('src/app/SendMenu.module.css', '.promptBox {', 'background'),
    ]
    // The ground is a step below the dialog, and a hairline closes it, so the well never rests on the step alone.
    const edges = [paintedWith('src/app/HowToDialog.module.css', '.prompt {', 'border'), paintedWith('src/app/SendMenu.module.css', '.promptBox {', 'border')]
    const failures: string[] = []
    const raised = parseColor(token('--raised'))
    for (const well of wells) {
      const ratio = contrastRatio(parseColor(token(well)), raised)
      if (ratio < 1.04) failures.push(`${well} on --raised (${ratio.toFixed(2)}:1)`)
    }
    for (const edge of edges) {
      const ratio = contrastRatio(over(edge, raised), raised)
      if (ratio < 1.12) failures.push(`${edge} on --raised (${ratio.toFixed(2)}:1)`)
    }
    expect(failures).toEqual([])
  })

  it('draws the edge of a text field at 3:1 against the shell and the field', () => {
    const fields = [
      ['src/inspector/view.module.css', '.input,'],
      ['src/inspector/notes.module.css', '.textarea {'],
      ['src/inspector/notes.module.css', '.compose {'],
    ] as const
    const failures: string[] = []
    for (const [path, selector] of fields) {
      const field = paintedWith(path, selector, 'background')
      const edge = paintedWith(path, selector, 'border')
      const fill = parseColor(token(field))
      const line = over(edge, fill)
      const onShell = contrastRatio(line, parseColor(token('--panel')))
      const onField = contrastRatio(line, fill)
      if (onShell < 3 || onField < 3) failures.push(`${path} ${selector} ${edge} (${onShell.toFixed(2)}:1 on the shell, ${onField.toFixed(2)}:1 on the field)`)
    }
    expect(failures).toEqual([])
  })

  it('marks the selected segment with a fill, and gives the others and the track nothing', () => {
    const path = 'src/app/Segmented.module.css'
    const fill = paintedWith(path, ".segment[aria-selected='true'],", 'background')
    const css = readSource(path)
    for (const selector of ['.track {', '.segment {']) {
      const rule = css.slice(css.indexOf(`\n${selector}`), css.indexOf('}', css.indexOf(`\n${selector}`)))
      expect(rule, selector).toContain('background: transparent')
      expect(rule, selector).not.toContain('box-shadow')
    }
    // The fill is one step, so the word steps too: ink when selected, the second tier when not.
    expect(paintedWith(path, ".segment[aria-selected='true'],", 'color')).toBe('--fg')
    expect(paintedWith(path, '.segment {', 'color')).toBe('--fg-2')
    const failures: string[] = []
    expect(contrastRatio(parseColor(token('--fg')), parseColor(token('--fg-2')))).toBeGreaterThanOrEqual(1.4)
    for (const ground of ['--panel', '--frame', '--raised'] as const) {
      const under = parseColor(token(ground))
      const step = contrastRatio(over(fill, under), under)
      const onHover = contrastRatio(over(fill, under), over('--hover', under))
      if (step < 1.11) failures.push(`${fill} on ${ground} (${step.toFixed(2)}:1)`)
      if (onHover < 1.04) failures.push(`${fill} against the hover fill on ${ground} (${onHover.toFixed(2)}:1)`)
    }
    expect(failures).toEqual([])
  })

  it('marks the current item of a menu or tool bar with a fill that stays apart from the hover fill', () => {
    // The arrow-key row, the picked item, the highlighted menu item, and the tool in use. A pointer hover is --hover; these stay.
    const current = [
      paintedWith(
        'src/app/rows.module.css',
        ".row:is([aria-current]:not([aria-current='false']), [data-picked='true'], [data-selected='true'])::before {",
        'background',
      ),
      paintedWith('src/whiteboard/Toolbar.module.css', ".button[aria-pressed='true'] {", 'background'),
    ]
    const failures: string[] = []
    const raised = parseColor(token('--raised'))
    for (const fill of current) {
      const ratio = contrastRatio(over(fill, raised), raised)
      if (ratio < 1.11) failures.push(`${fill} on --raised (${ratio.toFixed(2)}:1)`)
      const onHover = contrastRatio(over(fill, raised), over('--hover', raised))
      if (onHover < 1.04) failures.push(`${fill} against the hover fill (${onHover.toFixed(2)}:1)`)
    }
    expect(failures).toEqual([])
  })

  it('uses --accent-tint for selected and current controls, keeping --active for press states', () => {
    const selected = [
      ['src/app/TopBar.module.css', '.bar .tab[aria-current]:not(:disabled) {'],
      ['src/app/Segmented.module.css', ".segment[aria-selected='true'],"],
      ['src/app/rows.module.css', ".row:is([aria-current]:not([aria-current='false']), [data-picked='true'], [data-selected='true'])::before {"],
      ['src/whiteboard/Toolbar.module.css', ".button[aria-pressed='true'] {"],
    ] as const
    for (const [path, selector] of selected) {
      expect(paintedWith(path, selector, 'background'), `${path}: ${selector}`).toBe('--accent-tint')
    }
    for (const ground of ['--bg', '--panel', '--frame', '--raised'] as const) {
      const under = parseColor(token(ground))
      const step = contrastRatio(over('--accent-tint', under), under)
      const onHover = contrastRatio(over('--accent-tint', under), over('--hover', under))
      expect(step, `--accent-tint on ${ground}`).toBeGreaterThanOrEqual(1.11)
      expect(onHover, `--accent-tint against --hover on ${ground}`).toBeGreaterThanOrEqual(1.04)
    }
  })

  it('keeps a hairline visible on every ground it parts, and the strong one a step above it', () => {
    for (const ground of ['--bg', '--panel', '--raised'] as const) {
      const under = parseColor(token(ground))
      const line = contrastRatio(over('--border', under), under)
      const strong = contrastRatio(over('--border-strong', under), under)
      expect(line, ground).toBeGreaterThanOrEqual(1.12)
      expect(strong, ground).toBeGreaterThanOrEqual(1.29)
      expect(strong / line, ground).toBeGreaterThanOrEqual(1.1)
    }
  })
})

describe('the map', () => {
  function mapGrounds(): Array<[string, Rgba]> {
    return [['--raised', parseColor(token('--raised'))], ['--bg', parseColor(token('--bg'))], ...areas()]
  }

  it('draws the edge of a selected card at 3:1 against the card fill, the ground, and one or two group boxes', () => {
    const edges = [
      paintedWith('src/canvas/CardNode.module.css', '.card[data-highlighted] {', 'border-color'),
      paintedWith('src/canvas/CardNode.module.css', '.card[data-selected] {', 'border-color'),
      paintedWith('src/canvas/CardNode.module.css', ':global(.react-flow__node:focus-visible) .card {', 'border-color'),
      paintedWith('src/canvas/Canvas.module.css', '.canvas :global(.react-flow__edge:focus-visible .react-flow__edge-path) {', 'stroke'),
    ]
    const failures: string[] = []
    for (const edge of edges) {
      for (const [name, ground] of mapGrounds()) {
        const ratio = contrastRatio(parseColor(token(edge)), ground)
        if (ratio < 3) failures.push(`${edge} on ${name} (${ratio.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it('draws the lighter ring of a related card, as emphasis.ts writes it, at 3:1 against the card fill, the ground, and one or two group boxes', () => {
    const ring = readSource('src/canvas/emphasis.ts').match(/border-color: color-mix\(in srgb, var\((--[a-z0-9-]+)\) (\d+)%, transparent\)/)
    if (!ring?.[1] || !ring[2]) throw new Error('No ring in emphasis.ts')
    const failures: string[] = []
    for (const [name, ground] of mapGrounds()) {
      const ratio = contrastRatio(composite({ ...parseColor(token(ring[1])), a: Number(ring[2]) / 100 }, ground), ground)
      if (ratio < 3) failures.push(`${ring[1]} at ${ring[2]}% on ${name} (${ratio.toFixed(2)}:1)`)
    }
    expect(failures).toEqual([])
  })

  it("draws the user's marks (lines, arrowheads, edges, dots, drawings) at 3:1 on the card, the ground, and one or two group boxes", () => {
    // A share of amber mixed into a fill (a tile) is a fill, not a mark, and words have their own 4.5:1 tests.
    const marks = new Set<string>()
    for (const dir of ['src/canvas', 'src/whiteboard']) {
      for (const file of readdirSync(resolve(process.cwd(), dir))) {
        if (!/\.(css|ts|tsx)$/.test(file) || /\.test\.tsx?$/.test(file)) continue
        for (const line of readSource(`${dir}/${file}`).split('\n')) {
          if (line.includes('color-mix(')) continue
          for (const match of line.matchAll(/var\((--yours[a-z-]*)\)/g)) {
            const name = match[1]
            if (name && name !== '--yours-text' && name !== '--yours-tint') marks.add(name)
          }
        }
      }
    }
    expect(marks.size).toBeGreaterThan(0)
    const failures: string[] = []
    for (const mark of marks) {
      for (const [name, ground] of mapGrounds()) {
        const ratio = contrastRatio(parseColor(token(mark)), ground)
        if (ratio < 3) failures.push(`${mark} on ${name} (${ratio.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })
})

describe('the palette', () => {
  // Every color of the app, by family, as `lightness chroma hue`. A color token is one of these, alone or with an alpha,
  // and each of these has a token. A cool gray, one hue for each job, and one for each group.
  const DESK: Record<string, string[]> = {
    gray: [
      '0.19 0.004 270',
      '0.215 0.004 270',
      '0.262 0.004 270',
      '0.56 0.004 270',
      '0.58 0.004 270',
      '0.62 0.004 270',
      '0.76 0.004 270',
      '0.82 0.004 270',
      '0.94 0.002 270',
    ],
    'white and black': ['1 0 0', '0 0 0'],
    blue: ['0.78 0.11 245'],
    amber: ['0.84 0.13 78', '0.22 0.03 78'],
    yellow: ['0.86 0.13 100'],
    green: ['0.76 0.14 152', '0.79 0.13 152'],
    red: ['0.77 0.13 22', '0.52 0.16 25'],
    'group violet': ['0.72 0.125 293'],
    'group teal': ['0.8 0.105 185'],
    'group pink': ['0.72 0.14 350'],
    'group lime': ['0.82 0.13 130'],
  }
  const steps = new Set(Object.values(DESK).flat())

  const colorsOf = (css: string) =>
    [...css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].flatMap(([, name, value]) =>
      [...value!.matchAll(/oklch\(([\d.]+ [\d.]+ [\d.]+)/g)].map(([, step]): [string, string] => [name!, step!]),
    )

  it('takes every color from the palette, alone or with an alpha', () => {
    expect(
      colorsOf(tokensCss)
        .filter(([, step]) => !steps.has(step))
        .map(([name, step]) => `${name}: ${step}`),
    ).toEqual([])
  })

  it('lists no color that no token uses', () => {
    const used = new Set(colorsOf(tokensCss).map(([, step]) => step))
    expect([...steps].filter((step) => !used.has(step))).toEqual([])
  })

  it('writes no color in a form that the two checks above do not read', () => {
    expect(tokensCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|(?<![a-z])(?:rgba?|hsla?|hwb|lab|lch|oklab)\(\s*[\d.]/)
    expect(tokensCss).not.toMatch(/oklch\((?![\d.]+ [\d.]+ [\d.]+(?: \/ [\d.]+)?\))/)
  })

  it('has no theme or palette switch', () => {
    expect(tokensCss).not.toMatch(/data-(theme|palette|hues|system)|prefers-color-scheme/)
  })

  it('aligns --icon with --fg-3 and keeps --fg-2 separated from --fg-3', () => {
    expect(token('--icon'), `--icon`).toBe(token('--fg-3'))
    expect(contrastRatio(parseColor(token('--fg-2')), parseColor(token('--fg-3'))), `--fg-2/--fg-3`).toBeGreaterThanOrEqual(1.1)
  })

  it('caps signal and group OKLCH chroma to prevent high-chroma halation', () => {
    const chroma = (name: string) => rgbToOklch(parseColor(token(name))).C
    const signals = [
      '--line-strong',
      '--attention',
      '--attention-text',
      '--yours',
      '--yours-text',
      '--success',
      '--success-text',
      '--warning',
      '--warning-text',
      '--danger',
    ] as const
    for (const name of signals) {
      expect(chroma(name), `${name} chroma`).toBeLessThanOrEqual(0.146)
    }
    expect(chroma('--danger-fill'), '--danger-fill chroma').toBeLessThanOrEqual(0.161)
    for (const name of [...groupMarks, ...groupLines]) {
      expect(chroma(name), `${name} chroma`).toBeLessThanOrEqual(0.15)
    }
  })
})

// Four hues for group boxes.
describe('group hues', () => {
  it('sets the line and the mark of a hue by data-hue, and nothing else', () => {
    const rules = [...tokensCss.matchAll(/\[data-hue='([^']+)'\]\s*\{([^}]*)\}/g)]
    expect(rules.map((m) => m[1])).toEqual(['1', '2', '3', '4'])
    for (const [, hue, body] of rules) {
      expect(body!.replace(/\s+/g, ' ').trim()).toBe(`--group-line: var(--group-line-${hue}); --group-mark: var(--group-mark-${hue});`)
    }
  })

  it('edges a box with one pixel on screen, at every zoom, of exactly the color of its marker, at 3:1 on the canvas and on the box', () => {
    expect(readSource('src/canvas/GroupNode.module.css')).toContain('border: 1px solid var(--group-line);')
    // `e2e/dark.spec.ts` measures the line that the browser draws from this.
    expect(readSource('src/canvas/GroupNode.module.css').match(/border-width:[^;]*;/g)).toEqual([
      'border-width: round(nearest, calc(1px * var(--label-scale, 1)), 1px);',
    ])
    expect(paintedWith('src/app/EmptyState.module.css', '.map [data-outline-group] {', 'stroke')).toBe('--group-line')
    for (const [i, line] of groupLines.entries()) {
      expect(token(line), line).toBe(token(groupMarks[i]!))
      const edge = parseColor(token(line))
      // The edge says where a box ends: 3:1 on the canvas and on the box itself. The name of the group says which one it is.
      expect(contrastRatio(edge, parseColor(token('--bg'))), `${line} on the canvas`).toBeGreaterThanOrEqual(3)
      for (const [name, box] of areas()) expect(contrastRatio(edge, box), `${line} on ${name}`).toBeGreaterThanOrEqual(3)
    }
  })

  it('keeps a mark bright: every mark is a real color or a clear grey', () => {
    for (const mark of groupMarks) expect(rgbToOklch(parseColor(token(mark))).L, mark).toBeGreaterThanOrEqual(0.65)
  })

  it('tells the four hues apart by at least 10 (OKLab, times 100), and by at least 7 as a protan, a deutan and a tritan eye sees them', () => {
    const matrices = {
      normal: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      // Machado, Oliveira and Fernandes 2009, severity 1, on linear RGB.
      protan: [
        [0.152286, 1.052583, -0.204868],
        [0.114503, 0.786281, 0.099216],
        [-0.003882, -0.048116, 1.051998],
      ],
      deutan: [
        [0.367322, 0.860646, -0.227968],
        [0.280085, 0.672501, 0.047413],
        [-0.01182, 0.04294, 0.968881],
      ],
      tritan: [
        [1.255528, -0.076749, -0.178779],
        [-0.078411, 0.930809, 0.147602],
        [0.004733, 0.691367, 0.3039],
      ],
    } as const
    const seen = (name: string, kind: keyof typeof matrices) => {
      const color = parseColor(token(name))
      const linear = [color.r, color.g, color.b].map((c) => srgbToLinear(c))
      const out = matrices[kind].map((row) => Math.min(1, Math.max(0, row[0] * linear[0]! + row[1] * linear[1]! + row[2] * linear[2]!)))
      const encode = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
      return { r: encode(out[0]!), g: encode(out[1]!), b: encode(out[2]!), a: 1 }
    }
    const failures: string[] = []
    for (const names of [groupMarks, groupLines])
      for (const [kind, least] of [
        ['normal', 10],
        ['protan', 7],
        ['deutan', 7],
        ['tritan', 7],
      ] as const)
        for (let i = 0; i < names.length; i++)
          for (let j = i + 1; j < names.length; j++) {
            const apart = distance(seen(names[i]!, kind), seen(names[j]!, kind))
            if (apart < least) failures.push(`${names[i]} and ${names[j]}, ${kind} (${apart.toFixed(1)}, at least ${least})`)
          }
    expect(failures).toEqual([])
  })

  it('paints the ground of a box, of the cutout under a label and of the preview with the one neutral', () => {
    expect(paintedWith('src/canvas/GroupNode.module.css', '.area {', 'background')).toBe('--area')
    expect(paintedWith('src/canvas/RelationshipEdge.module.css', '.tint {', 'background')).toBe('--area')
    expect(paintedWith('src/app/EmptyState.module.css', '.map [data-outline-group] {', 'fill')).toBe('--area')
    expect(readSource('src/canvas/emphasis.ts')).toContain('{ background: var(--area-lift); }')
  })

  it('puts the hue on the box and on the preview, and none on the label cutout', () => {
    expect(readSource('src/canvas/GroupNode.tsx')).toContain('data-hue={data.hue}')
    expect(readSource('src/canvas/LabelCutout.tsx')).not.toContain('data-hue')
    expect(readSource('src/app/ExamplePreview.tsx')).toContain('data-hue={g.hue}')
  })
})

describe('the ramps and the gamut', () => {
  // The hue as written: a color of very low chroma loses its hue to the 8 bits of a pixel.
  const hueOf = (name: string) => Number(/^oklch\([\d.]+ [\d.]+ ([\d.]+)/.exec(token(name))?.[1])
  const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

  it('keeps every color of the tokens inside sRGB, without a clamp', () => {
    const failures: string[] = []
    for (const [name, value] of declared) {
      for (const [, L, C, H] of value.matchAll(/oklch\(([\d.]+) ([\d.]+) ([\d.]+)/g)) {
        const a = Number(C) * Math.cos((Number(H) * Math.PI) / 180)
        const b = Number(C) * Math.sin((Number(H) * Math.PI) / 180)
        const l = (Number(L) + 0.3963377774 * a + 0.2158037573 * b) ** 3
        const m = (Number(L) - 0.1055613458 * a - 0.0638541728 * b) ** 3
        const s = (Number(L) - 0.0894841775 * a - 1.291485548 * b) ** 3
        const linear = [
          4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
          -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
          -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
        ]
        if (linear.some((x) => x < -0.0005 || x > 1.0005)) failures.push(`${name}: ${value}`)
      }
    }
    expect(failures).toEqual([])
  })

  it('keeps one hue in each ramp', () => {
    const ramps: Array<[string[], number]> = [
      [['--group-mark-1', '--group-line-1'], 1],
      [['--group-mark-2', '--group-line-2'], 1],
      [['--group-mark-3', '--group-line-3'], 1],
      [['--group-mark-4', '--group-line-4'], 1],
      [['--yours', '--yours-text', '--yours-ink', '--focus'], 1],
      [['--attention', '--attention-text', '--guide', '--on-attention'], 1],
      [['--warning', '--warning-text'], 1],
      [['--success', '--success-text'], 1],
      [['--danger', '--danger-tint', '--danger-fill'], 6],
    ]
    for (const [names, within] of ramps) {
      const hues = names.map(hueOf)
      for (const [i, hue] of hues.entries()) expect(apart(hue, hues[0]!), `${names[i]} and ${names[0]}`).toBeLessThanOrEqual(within)
    }
  })

  it('reads the word and the glyph on an amber fill at 4.5:1', () => {
    expect(contrastRatio(parseColor(token('--on-attention')), parseColor(token('--attention')))).toBeGreaterThanOrEqual(4.5)
  })
})

// Task C3: one color per state.
describe('Task C3: the colors of the states', () => {
  const glyphTokens = ['--yours', '--fg-3', '--attention', '--success', '--warning'] as const
  const wordTokens = ['--yours-text', '--fg-3', '--attention-text', '--success-text', '--warning-text'] as const
  const surfaces = ['--bg', '--panel', '--frame', '--raised'] as const

  it(`reads every state glyph at 3:1 and every state word at 4.5:1 on every surface and group box`, () => {
    const failures: string[] = []
    // A state sits on a card or the sidebar, and a count or a tab can reach the box of a group, or two boxes over each other.
    const grounds: [string, Rgba][] = surfaces.map((surface) => [surface, parseColor(token(surface))])
    grounds.push(...areas())
    for (const [surface, ground] of grounds) {
      for (const t of glyphTokens) {
        const ratio = contrastRatio(parseColor(token(t)), ground)
        if (ratio < 3) failures.push(`${t} on ${surface} (${ratio.toFixed(2)}:1)`)
      }
      for (const t of wordTokens) {
        const ratio = contrastRatio(parseColor(token(t)), ground)
        if (ratio < 4.5) failures.push(`${t} on ${surface} (${ratio.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it(`has a -text step for each hue a state word uses`, () => {
    for (const hue of ['--yours', '--attention', '--success', '--warning']) expect(token(`${hue}-text`), hue).toBeTruthy()
  })

  it('keeps amber for what needs the user, and blue for the user, in the tokens', () => {
    const amber = rgbToOklch(parseColor(token('--attention'))).H
    const blue = rgbToOklch(parseColor(token('--yours'))).H
    expect(amber).toBeGreaterThan(60)
    expect(amber).toBeLessThan(90)
    expect(blue).toBeGreaterThan(220)
    expect(blue).toBeLessThan(270)
  })

  it('fills the bead of a revision with amber and writes on it in dark ink, and fills a removed one with grey', () => {
    const sheet = 'src/status/RevisionMark.module.css'
    const ratio = (fill: string, ink: string) => contrastRatio(parseColor(token(fill)), parseColor(token(ink)))
    expect(paintedWith(sheet, '.mark {', 'background')).toBe('--attention')
    expect(paintedWith(sheet, '.mark {', 'color')).toBe('--on-attention')
    expect(ratio('--attention', '--on-attention')).toBeGreaterThanOrEqual(4.5)
    expect(paintedWith(sheet, ".mark[data-bead='removed'] {", 'background')).toBe('--removed')
    expect(paintedWith(sheet, ".mark[data-bead='removed'] {", 'color')).toBe('--bg')
    expect(ratio('--removed', '--bg')).toBeGreaterThanOrEqual(4.5)
  })
})

describe('surfaces and what holds them up', () => {
  const alphas = (value: string) => [...value.matchAll(/\/ ([\d.]+)\)/g)].map((match) => Number(match[1]))

  it('shows a button with a ground by its edge, on the bar, on the sidebar and in a dialog', () => {
    expect(paintedWith('src/app/buttons.module.css', '.button {', 'border')).toBe('--border')
    for (const ground of ['--frame', '--panel'] as const) {
      const under = parseColor(token(ground))
      expect(contrastRatio(over('--border', under), under), ground).toBeGreaterThanOrEqual(1.19)
    }
  })

  it('dims the page behind a dialog without turning it to mud, and the dialog still stands off it', () => {
    expect(parseColor(token('--scrim')).a).toBeLessThanOrEqual(0.6)
    const dimmed = composite(parseColor(token('--scrim')), parseColor(token('--bg')))
    expect(contrastRatio(parseColor(token('--raised')), dimmed)).toBeGreaterThanOrEqual(1.23)
  })

  it('keeps the one shadow low: at most 0.5, and no surface at rest wears one', () => {
    expect([...declared.keys()].filter((name) => name.includes('shadow'))).toEqual(['--shadow-float'])
    for (const alpha of alphas(token('--shadow-float'))) expect(alpha).toBeLessThanOrEqual(0.5)
    for (const path of ['src/app/buttons.module.css', 'src/app/Segmented.module.css', 'src/app/Shell.module.css', 'src/app/Tip.module.css'])
      expect(readSource(path), path).not.toContain('--shadow-float')
  })

  it('gives a floating surface an outer edge, since a shadow alone does not show on a dark card', () => {
    const shadow = token('--shadow-float')
    expect(shadow).toMatch(/^0 0 0 1px oklch\(0 0 0 \//)
    const raised = parseColor(token('--raised'))
    const ring = composite({ r: 0, g: 0, b: 0, a: alphas(shadow)[0]! }, raised)
    expect(contrastRatio(ring, raised)).toBeGreaterThanOrEqual(1.15)
  })

  it('gives a tooltip the strong edge and no large shadow', () => {
    const css = readSource('src/app/Tip.module.css')
    expect(css).toContain('var(--border-strong)')
    expect(css).not.toContain('--shadow-float')
  })
})

// Task C6: a lit line takes the hue of the group it leads to.
describe('lit line ink', () => {
  const edgeFiles = ['src/canvas/RelationshipEdge.module.css', 'src/canvas/Canvas.module.css', 'src/canvas/emphasis.ts'] as const

  it('has every rule that lights a line read --lit, with the text color for a line that sets none', () => {
    expect(readSource('src/canvas/RelationshipEdge.module.css')).toMatch(
      /\.line:hover :global\(\.react-flow__edge-path\) \{\s*stroke: var\(--lit, var\(--fg\)\) !important;/,
    )
    expect(readSource('src/canvas/Canvas.module.css')).toMatch(
      /\.react-flow__edge:focus-visible \.react-flow__edge-path\) \{\s*stroke: var\(--lit, var\(--fg\)\) !important;/,
    )
    expect(readSource('src/canvas/emphasis.ts')).toContain('{ stroke: var(--lit, var(--fg)) !important; stroke-width: 1.75px !important; }')
  })

  it('never paints a lit line or the words of a lit line with the path color', () => {
    for (const file of edgeFiles) expect(readSource(file), file).not.toContain('var(--line-strong)')
    expect(readSource('src/canvas/RelationshipEdge.tsx')).not.toContain("'var(--line-strong)'")
  })

  it('draws the words of a selected line in the text color', () => {
    expect(paintedWith('src/canvas/RelationshipEdge.module.css', '.pill[data-selected] {', 'color')).toBe('--fg')
  })

  it('passes the ink of a line as a token name in the custom property --lit, never a hex or a style element per line', () => {
    expect(readSource('src/canvas/RelationshipEdge.tsx')).toContain("'--lit': data.lit")
    expect(readSource('src/canvas/buildGraph.ts')).not.toMatch(/lit = [^\n]*#[0-9a-f]{3,6}/i)
  })
})

describe('the pairs that the redesign measured', () => {
  // Every pair of words, marks and lines with the ground under it that the approved prototype was measured on.
  const at = (name: string) => parseColor(token(name))

  it(`reads the names, words and lines of a group on its box, at rest and under the pointer,`, () => {
    const failures: string[] = []
    const check = (what: string, color: Rgba, ground: Rgba, least: number) => {
      const ratio = contrastRatio(color, ground)
      if (ratio < least) failures.push(`${what}: ${ratio.toFixed(2)}, at least ${least}`)
    }
    const bg = at('--bg')
    // The pointer on a box in the far view lifts its ground (--area-lift).
    for (const [state, ground, name] of [
      ['', over('--area', bg), 11],
      [', two boxes', over('--area', over('--area', bg)), 11],
      [', pointer on it', over('--area-lift', bg), 11],
    ] as const) {
      check(`group name on a box${state}`, at('--fg'), ground, name)
      check(`connection words on a box${state}`, at('--fg-2'), ground, 4.5)
      check(`quiet words on a box${state}`, at('--fg-3'), ground, 4.5)
      check(`card edge on a box${state}`, at('--card-edge'), ground, 3)
      for (const [i, line] of groupLines.entries()) check(`lit line of hue ${i + 1} on a box${state}`, at(line), ground, 3)
    }
    for (const line of groupLines) check(`lit line of ${line} on the canvas`, at(line), bg, 3)
    for (const ground of ['--panel', '--bg'] as const) {
      check(`--fg on ${ground}`, at('--fg'), at(ground), 4.5)
      for (const fill of ['--hover', '--active'] as const) {
        const lit = over(fill, at(ground))
        for (const ink of ['--fg', '--fg-2', '--fg-3'] as const) check(`${ink} on ${ground} with ${fill}`, at(ink), lit, 4.5)
      }
    }
    check('symbol on the sidebar', at('--fg-4'), at('--panel'), 3)
    check('symbol on a card', at('--fg-4'), at('--raised'), 3)
    check('icon on the sidebar', at('--icon'), at('--panel'), 4.5)
    check('words of the user on the sidebar', at('--yours-text'), at('--panel'), 4.5)
    check('mark of the user on the sidebar', at('--yours'), at('--panel'), 3)
    expect(failures).toEqual([])
  })

  it('draws the name of a walkthrough in ink in its bar, and its count stays grey', () => {
    expect(paintedWith('src/scenarios/WalkthroughBar.module.css', '.title', 'color')).toBe('--fg')
    expect(paintedWith('src/scenarios/WalkthroughBar.module.css', '.count', 'color')).toBe('--fg-3')
  })

  it('draws the name of a group in ink on the map', () => {
    expect(paintedWith('src/canvas/GroupNode.module.css', '.name {', 'color')).toBe('--fg')
  })

  // The name of a thing is full ink. Grey is for what describes it: a summary, a count, a section label.
  const painted = (path: string, selector: string, property: string, token: string) =>
    expect(paintedWith(path, selector, property), `${path}: ${selector} ${property}`).toBe(token)

  it('draws the name of a part in ink on its card, on its far tile and on its far name tag', () => {
    painted('src/canvas/CardNode.module.css', '.label {', 'color', '--fg')
    painted('src/canvas/CardNode.module.css', ":global([data-naming='list']) .tileName {", 'color', '--fg')
    painted('src/canvas/CardNode.module.css', ':global([data-far]) :global(.react-flow__node:hover) .tip,', 'color', '--fg')
  })

  it('draws the name of the board and of each place in ink in the top bar', () => {
    painted('src/app/TopBar.module.css', '.bar .name {', 'color', '--fg')
    painted('src/app/TopBar.module.css', '.bar .tab {', 'color', '--fg')
    painted('src/app/TopBar.module.css', '.bar .tab[aria-current]:not(:disabled) {', 'color', '--fg')
    painted('src/app/TopBar.module.css', '.bar .crumb {', 'color', '--fg')
  })

  it('draws the names in ink in the Overview and in the title of the sidebar, and its labels stay grey', () => {
    const overview = 'src/overview/Overview.module.css'
    painted(overview, '.name {', 'color', '--fg')
    painted(overview, '.label {', 'color', '--fg-3')
    painted(overview, '.note {', 'color', '--fg-2')
    painted('src/inspector/view.module.css', '.title {', 'color', '--fg')
  })
})

describe('the type and the shapes', () => {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(path)
      else if (/\.(css|ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(path)
    }
  }
  walk('src')
  const sources = files.map((path) => [path, readSource(path).replace(/\/\*[\s\S]*?\*\//g, '')] as const)
  const root = tokensCss.slice(tokensCss.lastIndexOf('\n:root {'))
  const value = (name: string) => root.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]

  it('has four sizes, three weights, and one tracking with a tighter one for the title of a page', () => {
    expect([...root.matchAll(/--text-[a-z0-9]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['12px', '13px', '14px', '24px'])
    expect([...root.matchAll(/--weight-[a-z]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['400', '500', '600'])
    expect(value('--tracking')).toBe('-0.15px')
    expect(value('--tracking-title')).toBe('-0.01em')
  })

  it('sets a title in the strong weight, and nothing else', () => {
    const titles = [
      'src/app/EmptyState.module.css .title {',
      'src/app/HowToDialog.module.css .title {',
      'src/app/Modal.module.css .title {',
      'src/app/ShortcutsDialog.module.css .title {',
      'src/inspector/view.module.css .title {',
      'src/overview/Overview.module.css .title {',
    ]
    const strong: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css')) continue
      for (const m of source.matchAll(/(?:^|\n)([^\n{}]+\{)[^}]*font-weight:\s*var\(--weight-strong\)/g)) strong.push(`${path} ${m[1]!.trim()}`)
    }
    expect(strong.sort()).toEqual([...titles].sort())
  })

  it('has radii of 4, 8, 12 and 16, and a round one for a scrollbar thumb and a step number', () => {
    expect([...root.matchAll(/--radius-[a-z]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['4px', '8px', '12px', '16px', '999px'])
  })

  it('rounds each kind of thing one way: a map card 12, an area, a card and a dialog 16, a menu 12, and every button 8', () => {
    const radius = (path: string, selector: string) => paintedWith(path, selector, 'border-radius')
    expect(radius('src/canvas/CardNode.module.css', '.card {')).toBe('--radius-md')
    expect(radius('src/canvas/GroupNode.module.css', '.area {')).toBe('--radius-lg')
    for (const path of ['Modal', 'HowToDialog', 'ShortcutsDialog', 'SendMenu']) {
      const selector = path === 'SendMenu' ? '.panel {' : '.dialog {'
      expect(radius(`src/app/${path}.module.css`, selector), path).toBe('--radius-lg')
    }
    expect(radius('src/commands/CommandMenu.module.css', '.root {')).toBe('--radius-lg')
    expect(radius('src/app/menu.module.css', '.popup {')).toBe('--radius-md')
    expect(radius('src/app/buttons.module.css', '.button {')).toBe('--radius-sm')
  })

  it('sets no radius on a button variant, so all take the 8px of .button', () => {
    const css = readSource('src/app/buttons.module.css').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, selector, body] of css.matchAll(/(?:^|\n)(\.[a-z]+(?:\.[a-z]+)?)\s*\{([^}]*)\}/g)) {
      if (selector === '.button') continue
      expect(body, selector).not.toContain('border-radius')
    }
  })

  it('gives no button the round radius: only the scrollbar thumb and the step number of the empty screen name it', () => {
    const found: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css') || path === 'src/styles/tokens.css') continue
      if (source.includes('--radius-pill')) found.push(path)
    }
    expect(found.sort()).toEqual(['src/app/EmptyState.module.css', 'src/index.css'])
    expect(paintedWith('src/app/EmptyState.module.css', '.step > span:first-child {', 'border-radius')).toBe('--radius-pill')
    expect(readSource('src/index.css')).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*--radius-pill/)
  })

  it('rounds no corner and sets no weight with a number of its own', () => {
    const found: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css') || path === 'src/styles/tokens.css') continue
      // A mark of a few pixels takes 1 or 2, and a dot is a circle.
      for (const [, radius] of source.matchAll(/border(?:-[a-z]+)*-radius:\s*([^;}]+)/g)) {
        const numbers = radius!.replaceAll('var(--label-scale, 1)', '').match(/(?<![-\w])\d[\d.]*[a-z%]*/g) ?? []
        if (numbers.some((number) => !['0', '1px', '2px', '50%'].includes(number))) found.push(`${path}: ${radius}`)
      }
      for (const [, weight] of source.matchAll(/font-weight:\s*([^;}]+)/g))
        if (!/^(inherit|var\(--weight-[a-z]+\))/.test(weight!)) found.push(`${path}: ${weight}`)
    }
    expect(found).toEqual([])
  })

  // A size or a leading with a number of its own, as `path: value`. Each one is named, and the list can only shrink.
  const OWN_LEADING = [
    'src/app/HowToDialog.module.css: 18px',
    'src/app/SendMenu.module.css: 16px',
    'src/canvas/CardNode.module.css: calc(17px * var(--title-scale, 1))',
    'src/canvas/CardNode.module.css: calc(17px * var(--title-scale, 1))',
    'src/canvas/RelationshipEdge.module.css: calc(16px * var(--label-scale, 1))',
  ]

  it('sets every font size from a type token, and a leading of its own only where it is named', () => {
    // A number inside a token, or in the fallback of one, is the token's. A leading of 1 sets no leading at all, for one glyph.
    const own = (value: string) => /(?<![-\w])\d/.test(value.replace(/var\(--[a-z0-9-]+(?:,[^()]*)?\)/g, ''))
    const sizes: string[] = []
    const leadings: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css') || path === 'src/styles/tokens.css') continue
      for (const [, size] of source.matchAll(/(?<![-\w])font(?:-size)?:\s*([^;}]+)/g)) if (own(size!.trim())) sizes.push(`${path}: ${size!.trim()}`)
      for (const [, leading] of source.matchAll(/(?<![-\w])line-height:\s*([^;}]+)/g)) {
        if (own(leading!.trim()) && leading!.trim() !== '1') leadings.push(`${path}: ${leading!.trim()}`)
      }
    }
    expect(sizes).toEqual([])
    expect(leadings.sort()).toEqual([...OWN_LEADING].sort())
  })

  it('has one palette: no attribute and no system setting picks another set of colors', () => {
    expect(sources.filter(([, source]) => /data-(theme|palette)|dataset\.(theme|palette)|prefers-color-scheme/.test(source)).map(([path]) => path)).toEqual([])
  })

  it('reads no token that does not exist', () => {
    // Base UI sets this one on the popup that it places.
    const known = new Set<string>(['--available-height'])
    for (const [, source] of sources) for (const [, name] of source.matchAll(/(--[a-z][a-z0-9-]*)['"]?\]?\s*:/g)) known.add(name!)
    for (const [, source] of sources) for (const [, name] of source.matchAll(/setProperty\(\s*['"](--[a-z0-9-]+)/g)) known.add(name!)
    const missing = new Set<string>()
    // A name with a fallback may be unset. A name that a template string completes (`--group-${n}`) is not read here.
    for (const [path, source] of sources)
      for (const [, name] of source.matchAll(/var\((--[a-z][a-z0-9-]*[a-z0-9])\)/g)) if (!known.has(name!)) missing.add(`${path}: ${name}`)
    expect([...missing]).toEqual([])
  })
})

// The circle that marks a group: one filled dot, or a ring for the parts that are in no group.
describe('group dot', () => {
  const sheet = readSource('src/app/GroupDot.module.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('fills the dot from the token made for a fill, and never from a line color or a word color', () => {
    const fills = [...sheet.matchAll(/(?:^|[;{\s])background(?:-color)?\s*:\s*([^;}]+)/g)].map((m) => m[1]!.trim())
    expect(fills.length).toBeGreaterThan(0)
    for (const value of fills) {
      expect(value, 'a fill').not.toMatch(/--group-line|--group-\d|--fg|-text\b|--accent/)
      expect(value, 'a fill').toMatch(/^(none|CanvasText|var\(--group-mark\))$/)
    }
  })

  it('draws the ring of the ungrouped parts at 3:1 or higher against every shell and canvas surface', () => {
    const ring = paintedWith('src/app/GroupDot.module.css', ".dot[data-form='ungrouped'] {", 'box-shadow')
    expect(ring).toBe('--fg-3')
    const color = parseColor(token(ring))
    for (const ground of ['--bg', '--panel', '--raised'] as const) {
      expect(contrastRatio(color, parseColor(token(ground))), `${ring} on ${ground}`).toBeGreaterThanOrEqual(3)
    }
    const selectedPanel = over('--accent-tint', parseColor(token('--panel')))
    expect(contrastRatio(color, selectedPanel), `${ring} on selected panel`).toBeGreaterThanOrEqual(3)
  })

  it('keeps the dot and the ring in forced colors, where no hue is left to tell them apart', () => {
    const forced = sheet.slice(sheet.indexOf('@media (forced-colors: active)'))
    expect(forced).toMatch(/background:\s*CanvasText/)
    expect(forced).toMatch(/box-shadow:\s*inset 0 0 0 1\.5px CanvasText/)
  })
})
