import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { labToRgb, parseColor, type Rgba } from '../../scripts/lib/color.ts'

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

const groupHues = ['--group-1', '--group-2', '--group-3', '--group-4'] as const
const groupMarks = ['--group-mark-1', '--group-mark-2', '--group-mark-3', '--group-mark-4'] as const
const groupTints = ['--group-mark-tint-1', '--group-mark-tint-2', '--group-mark-tint-3', '--group-mark-tint-4'] as const
const groupLines = ['--group-line-1', '--group-line-2', '--group-line-3', '--group-line-4'] as const
const groupCards = ['--group-mark-card-1', '--group-mark-card-2', '--group-mark-card-3', '--group-mark-card-4'] as const

type WashShare = '--wash-share' | '--wash-share-2'

// A group wash is the hue of the group at a small share over the ground, as `GroupNode.module.css` draws it. Each hue has its
// own share (`--wash-N`, and `--wash-N-2` where two areas of the hue overlap), as the rule `[data-hue='N']` sets it.
function washOf(hue: (typeof groupHues)[number], share: WashShare): Rgba {
  const bg = parseColor(token('--bg'))
  const name = hue.replace('--group-', '--wash-') + (share === '--wash-share' ? '' : '-2')
  return composite({ ...parseColor(token(hue)), a: Number.parseFloat(token(name)) / 100 }, bg)
}

/** The area of every group, and the place where two areas of it overlap: the grounds that text, marks and lines meet on the map. */
function areas(): Array<[string, Rgba]> {
  return groupHues.flatMap((hue) => (['--wash-share', '--wash-share-2'] as const).map((share): [string, Rgba] => [`${hue} at ${share}`, washOf(hue, share)]))
}

describe('the surfaces', () => {
  const grounds = ['--bg', '--panel', '--frame', '--raised'] as const

  it('keeps every surface, line and text one warm gray, or white or black at an alpha', () => {
    const names = [
      ...grounds,
      ...['--hover', '--active', '--border', '--border-strong', '--card-edge', '--line', '--scrim'],
      ...['--fg', '--fg-2', '--fg-3', '--fg-4', '--icon'],
      ...['--accent', '--accent-fill', '--accent-text', '--accent-tint', '--on-accent', '--thumb', '--thumb-on', '--thumb-grab'],
    ]
    for (const name of names) {
      const [, chroma, hue] = /^oklch\([\d.]+ ([\d.]+) ([\d.]+)/.exec(token(name)) ?? []
      expect(Number(chroma), `${name} chroma`).toBeLessThanOrEqual(0.008)
      if (Number(chroma) > 0) expect(hue, `${name} hue`).toBe('85')
    }
  })

  it('steps up from the canvas to the bar and the sidebar, and to the cards, and is never pure black', () => {
    const L = (name: string) => rgbToOklch(parseColor(token(name))).L
    expect(token('--frame')).toBe(token('--panel'))
    expect(L('--bg')).toBeGreaterThanOrEqual(0.19)
    expect(L('--panel') - L('--bg')).toBeGreaterThanOrEqual(0.015)
    expect(L('--raised') - L('--panel')).toBeGreaterThanOrEqual(0.025)
  })

  it('draws the card edge at 3:1 against the card, the canvas and the area of every group', () => {
    const failures: string[] = []
    const edge = parseColor(token('--card-edge'))
    const under: Array<[string, Rgba]> = [
      ['--raised', parseColor(token('--raised'))],
      ['--bg', parseColor(token('--bg'))],
      ...groupHues.map((hue): [string, Rgba] => [hue, washOf(hue, '--wash-share')]),
    ]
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

  it('shows a group area, a hover, and a press as a step of their own on the ground under them', () => {
    const L = (color: Rgba) => rgbToOklch(color).L
    const bg = parseColor(token('--bg'))
    for (const hue of groupHues) expect(Math.abs(L(bg) - L(washOf(hue, '--wash-share'))), hue).toBeGreaterThanOrEqual(0.017)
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

  it('keeps the top bar on text tiers 1 and 2, because a pressed control there must hold 4.5:1', () => {
    const css = readSource('src/app/TopBar.module.css')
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

  it('keeps a group area quiet: one step from the canvas, with little chroma', () => {
    const bg = parseColor(token('--bg'))
    for (const hue of groupHues) {
      const area = washOf(hue, '--wash-share')
      const step = contrastRatio(area, bg)
      expect(step, hue).toBeGreaterThanOrEqual(1.15)
      expect(step, hue).toBeLessThanOrEqual(1.25)
      expect(rgbToOklch(area).C, hue).toBeLessThanOrEqual(0.05)
    }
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

  it('keeps every lit line at 3:1 on the ground, on a card, and on the single and overlapping wash of every group', () => {
    const failures: string[] = []
    const bg = parseColor(token('--bg'))
    const grounds: [string, Rgba][] = [
      ['--bg', bg],
      ['--raised', parseColor(token('--raised'))],
    ]
    grounds.push(...areas())
    // The lit line of a group, the path of a walkthrough, the user's line, and the line to a part with no group.
    for (const name of [...groupLines, '--line-strong', '--yours-ink', '--fg'])
      for (const [ground, color] of grounds) {
        const ratio = contrastRatio(parseColor(token(name)), color)
        if (ratio < 3) failures.push(`${name} on ${ground}: ${ratio.toFixed(2)}`)
      }
    expect(failures).toEqual([])
  })

  it('never gives a group the color of the user, of the path, of a state or of danger, as a mark, as a wash or as a line', () => {
    const failures: string[] = []
    // The wash is the biggest patch of the hue, so it keeps the widest gap. A blue group and an amber one share their hue
    // family with the user and with what waits: their marks are a small disc beside a name, and those carry a glyph and a word.
    const families = [
      [groupHues, 11.5, 7.5],
      [groupMarks, 6, 4],
      [groupLines, 6, 4],
    ] as const
    for (const [names, far, near] of families)
      for (const name of names) {
        const color = parseColor(token(name))
        const limits = { '--yours': far, '--attention': far, '--line-strong': far, '--danger': far, '--warning': near, '--success': near }
        for (const [other, limit] of Object.entries(limits)) {
          const apart = distance(color, parseColor(token(other)))
          if (apart < limit) failures.push(`${name} and ${other} (${apart.toFixed(1)}, at least ${limit})`)
        }
      }
    expect(failures).toEqual([])
  })

  it('gives each group one hue of its own: blue, violet, green, amber, at least 40 degrees apart', () => {
    for (const [i, expected] of [252, 302, 152, 72].entries())
      for (const name of [groupHues[i]!, groupMarks[i]!, groupLines[i]!, groupTints[i]!])
        expect(Math.abs(rgbToOklch(parseColor(token(name))).H - expected), name).toBeLessThanOrEqual(8)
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

  it('passes 4.5:1 for every text token on a single and an overlapping group wash', () => {
    expectReadable(areas().flatMap(([name, ground]) => on(textTokens, name, ground)))
  })

  it('passes 4.5:1 on the tints: a note of the user, at rest and just added, and a button that removes, hovered', () => {
    const tint = parseColor(token('--yours-tint'))
    const note = { ...tint, a: tint.a * 0.55 }
    const panel = parseColor(token('--panel'))
    expect(readSource('src/inspector/notes.module.css')).toContain('background: color-mix(in srgb, var(--yours-tint) 55%, transparent);')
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
    // over the cutout. The cutout is the map color with the group areas under the label painted again on it,
    // so it is the ground, one group wash, or two overlapping ones.
    const inks = ['--fg-2'] as const
    const grounds = (): Array<[string, Rgba]> => [['--bg', parseColor(token('--bg'))], ...areas()]

    function faded(ink: string, under: Rgba): Rgba {
      const share = Number.parseFloat(token('--faded-label')) / 100
      return composite({ ...parseColor(token(ink)), a: share }, under)
    }

    it('passes 4.5:1 on the ground and on a single and an overlapping group wash', () => {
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

    it('models what the map draws: the label ink at --faded-label on a cutout of the ground and --wash-share areas', () => {
      const css = readFileSync(resolve(process.cwd(), 'src/canvas/RelationshipEdge.module.css'), 'utf8')
      const rule = (selector: string) => {
        const start = css.indexOf(`${selector} {`)
        if (start === -1) throw new Error(`Missing rule ${selector}`)
        return css.slice(start, css.indexOf('}', start))
      }
      expect(rule('.pill[data-dimmed]')).toContain('color: color-mix(in srgb, var(--fg-2) var(--faded-label), transparent);')
      expect(rule('.backdrop')).toContain('background: var(--bg);')
      expect(rule('.tint')).toContain('background: color-mix(in srgb, var(--group-ink) var(--wash-share), transparent);')
      // Two tints over each other are the overlapping wash.
      for (const hue of ['1', '2', '3', '4']) {
        const one = Number.parseFloat(token(`--wash-${hue}`)) / 100
        const two = Number.parseFloat(token(`--wash-${hue}-2`)) / 100
        expect(1 - (1 - one) ** 2, hue).toBeCloseTo(two, 3)
      }
      const emphasis = readFileSync(resolve(process.cwd(), 'src/canvas/emphasis.ts'), 'utf8')
      expect(emphasis).toContain('color: color-mix(in srgb, var(--fg-2) var(--faded-label), transparent);')
    })
  })

  it('keeps the values of the grounds and of the blue', () => {
    expect(token('--bg')).toBe('oklch(0.225 0.004 85)')
    expect(token('--panel')).toBe('oklch(0.253 0.004 85)')
    expect(token('--frame')).toBe('oklch(0.253 0.004 85)')
    expect(token('--raised')).toBe('oklch(0.285 0.005 85)')
    for (const name of ['--yours', '--yours-text', '--yours-ink']) expect(token(name), name).toBe('oklch(0.81 0.075 245)')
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

describe('code on its ground', () => {
  // The ground of code is a veil of the ink over the surface under it, so it shows on every surface, and the words on it stay readable.
  const veil = (surface: Rgba): Rgba => composite({ ...parseColor(token('--fg')), a: 0.08 }, surface)

  it('keeps 4.5:1 for the words of code on its ground, on every surface that holds code, at rest, hovered, pressed and chosen', () => {
    const failures: string[] = []
    for (const surface of ['--bg', '--panel', '--frame', '--raised'] as const)
      for (const fill of [null, '--hover', '--active', '--accent-tint'] as const)
        for (const ink of ['--fg', '--fg-2', '--fg-3'] as const) {
          // The quietest ink is the detail of the revision banner, which stands on a surface at rest and is never a chosen row.
          if (ink === '--fg-3' && fill === '--accent-tint') continue
          const base = parseColor(token(surface))
          const ground = veil(fill ? over(fill, base) : base)
          const ratio = contrastRatio(parseColor(token(ink)), ground)
          if (ratio < 4.5) failures.push(`${ink} on code on ${surface}${fill ?? ''} (${ratio.toFixed(2)}:1)`)
        }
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

  it('draws the edge of a selected card at 3:1 against the card fill, the ground, and one or two group washes', () => {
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

  it('draws the lighter ring of a related card, as emphasis.ts writes it, at 3:1 against the card fill, the ground, and one or two group washes', () => {
    const ring = readSource('src/canvas/emphasis.ts').match(/border-color: color-mix\(in srgb, var\((--[a-z0-9-]+)\) (\d+)%, transparent\)/)
    if (!ring?.[1] || !ring[2]) throw new Error('No ring in emphasis.ts')
    const failures: string[] = []
    for (const [name, ground] of mapGrounds()) {
      const ratio = contrastRatio(composite({ ...parseColor(token(ring[1])), a: Number(ring[2]) / 100 }, ground), ground)
      if (ratio < 3) failures.push(`${ring[1]} at ${ring[2]}% on ${name} (${ratio.toFixed(2)}:1)`)
    }
    expect(failures).toEqual([])
  })

  it("draws the user's marks (lines, arrowheads, edges, dots, drawings) at 3:1 on the card, the ground, and one or two group washes", () => {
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
  // and each of these has a token. A warm gray, one hue for each job, and one for each group.
  const DESK: Record<string, string[]> = {
    gray: [
      '0.225 0.004 85',
      '0.253 0.004 85',
      '0.285 0.005 85',
      '0.56 0.006 85',
      '0.58 0.006 85',
      '0.62 0.006 85',
      '0.775 0.008 85',
      '0.815 0.007 85',
      '0.935 0.004 85',
    ],
    'white and black': ['1 0 0', '0 0 0'],
    blue: ['0.81 0.075 245'],
    amber: ['0.82 0.11 72'],
    yellow: ['0.82 0.1 98'],
    green: ['0.72 0.11 152', '0.79 0.11 152'],
    red: ['0.79 0.11 25', '0.52 0.15 27'],
    'group blue': ['0.75 0.095 252', '0.29 0.042 252', '0.492 0.148 255.4'],
    'group violet': ['0.75 0.112 302', '0.29 0.048 302', '0.484 0.167 295.9'],
    'group green': ['0.75 0.142 152', '0.29 0.037 152', '0.483 0.114 151.3'],
    'group amber': ['0.75 0.116 72', '0.29 0.03 72', '0.475 0.089 66.7'],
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

// Task C2: four hues for group areas.
describe('group hues', () => {
  it('holds the overlap share of each hue at the share of two areas laid over each other: 1 - (1 - share) squared', () => {
    for (const n of [1, 2, 3, 4]) {
      const one = Number.parseFloat(token(`--wash-${n}`)) / 100
      const two = Number.parseFloat(token(`--wash-${n}-2`)) / 100
      expect(two * 100, `--wash-${n}-2`).toBeCloseTo(100 * (1 - (1 - one) ** 2), 2)
    }
  })

  it('sets the ink, the line, the mark, its tint and the two wash shares of a hue by data-hue', () => {
    const rules = [...tokensCss.matchAll(/\[data-hue='([^']+)'\]\s*\{([^}]*)\}/g)]
    expect(rules.map((m) => m[1])).toEqual(['1', '2', '3', '4'])
    for (const [, hue, body] of rules) {
      expect(body!.replace(/\s+/g, ' ').trim()).toBe(
        `--group-ink: var(--group-${hue}); --group-line: var(--group-line-${hue}); --group-mark: var(--group-mark-${hue}); ` +
          `--group-mark-tint: var(--group-mark-tint-${hue}); --group-mark-card: var(--group-mark-card-${hue}); --wash-share: var(--wash-${hue}); --wash-share-2: var(--wash-${hue}-2);`,
      )
    }
  })

  it('outlines an area with its own tint and a little of its mark, mixed again where the hue is set', () => {
    const rule = tokensCss.match(/:root,\s*\[data-hue\]\s*\{([^}]*)\}/)?.[1]
    expect(rule?.trim()).toBe('--group-edge: color-mix(in oklab, var(--group-mark) var(--mark-edge-share), var(--group-mark-tint));')
    const share = Number.parseFloat(token('--mark-edge-share')) / 100
    const bg = parseColor(token('--bg'))
    for (const [i, mark] of groupMarks.entries()) {
      const [from, to] = [toLab(parseColor(token(mark))), toLab(parseColor(token(groupTints[i]!)))]
      const edge = labToRgb(...([0, 1, 2].map((k) => from[k]! * share + to[k]! * (1 - share)) as [number, number, number]))
      // The outline says where an area ends: a step of its own on the canvas and on its wash. The name of the group says which one it is.
      expect(contrastRatio(edge, bg), `${mark} on the canvas`).toBeGreaterThanOrEqual(1.4)
      expect(contrastRatio(edge, washOf(groupHues[i]!, '--wash-share')), `${mark} on its area`).toBeGreaterThanOrEqual(1.2)
    }
  })

  it('tells the four marks apart by at least 8, and the four tints by at least 1.5 (OKLab, times 100)', () => {
    const failures: string[] = []
    for (const [names, limit] of [
      [groupMarks, 8],
      [groupTints, 1.5],
    ] as const)
      for (let i = 0; i < names.length; i++)
        for (let j = i + 1; j < names.length; j++) {
          const apart = distance(parseColor(token(names[i]!)), parseColor(token(names[j]!)))
          if (apart < limit) failures.push(`${names[i]} and ${names[j]} (${apart.toFixed(2)})`)
        }
    expect(failures).toEqual([])
  })

  it('keeps a mark bright: every mark is a real color or a clear grey', () => {
    for (const mark of groupMarks) expect(rgbToOklch(parseColor(token(mark))).L, mark).toBeGreaterThanOrEqual(0.65)
  })

  it('tells the four washes apart: any two differ by at least 1.15 (OKLab, times 100)', () => {
    const failures: string[] = []
    const washes = groupHues.map((hue) => washOf(hue, '--wash-share'))
    for (let i = 0; i < washes.length; i++)
      for (let j = i + 1; j < washes.length; j++) {
        const apart = distance(washes[i]!, washes[j]!)
        if (apart < 1.15) failures.push(`hue ${i + 1} and hue ${j + 1} (${apart.toFixed(2)})`)
      }
    expect(failures).toEqual([])
  })

  it('has no area, label cutout, or preview that still paints a wash from the text color', () => {
    for (const file of ['src/canvas/GroupNode.module.css', 'src/canvas/RelationshipEdge.module.css', 'src/app/EmptyState.module.css', 'src/canvas/emphasis.ts'])
      expect(readSource(file), file).not.toContain('var(--fg) var(--wash-share')
  })

  it('puts the hue on the area, on each piece of a label cutout that paints it again, and on the preview', () => {
    expect(readSource('src/canvas/GroupNode.tsx')).toContain('data-hue={data.hue}')
    expect(readSource('src/canvas/LabelCutout.tsx')).toContain('data-hue={a.hue}')
    expect(readSource('src/app/ExamplePreview.tsx')).toContain('data-hue={g.hue}')
  })
})

// Task C3: one color per state.
describe('Task C3: the colors of the states', () => {
  const glyphTokens = ['--yours', '--fg-3', '--attention', '--success', '--warning'] as const
  const wordTokens = ['--yours-text', '--fg-3', '--attention-text', '--success-text', '--warning-text'] as const
  const surfaces = ['--bg', '--panel', '--frame', '--raised'] as const

  it(`reads every state glyph at 3:1 and every state word at 4.5:1 on every surface and group wash`, () => {
    const failures: string[] = []
    // A state sits on a card or the sidebar, and a count or a tab can reach the single or the overlapping wash of any group.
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

  it('draws the word of the Changed tabs in amber and the changed-row dot of the Overview in --attention', () => {
    expect(readSource('src/canvas/CardNode.module.css')).toMatch(/\.revision\[data-revision='changed'\]\s*\{[^}]*var\(--attention-text\)/)
    expect(readSource('src/canvas/RelationshipEdge.module.css')).toMatch(/\.revision\[data-edge-revision='changed'\]\s*\{[^}]*var\(--attention-text\)/)
    expect(readSource('src/overview/Overview.module.css')).toMatch(/\.dot\s*\{[^}]*border-radius: 50%;[^}]*var\(--attention\)/)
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

  it(`reads the names, words and lines of a group on its area, at rest and under the pointer,`, () => {
    const failures: string[] = []
    const check = (what: string, color: Rgba, ground: Rgba, least: number) => {
      const ratio = contrastRatio(color, ground)
      if (ratio < least) failures.push(`${what}: ${ratio.toFixed(2)}, at least ${least}`)
    }
    for (const [i, hue] of groupHues.entries()) {
      const area = washOf(hue, '--wash-share')
      const two = washOf(hue, '--wash-share-2')
      // The pointer on an area doubles its wash (GroupNode.module.css).
      for (const [state, ground, name] of [
        ['', area, 11],
        [', pointer on it', two, 9],
      ] as const) {
        check(`group name on ${hue}${state}`, at('--fg'), ground, name)
        check(`connection words on ${hue}${state}`, at('--fg-2'), ground, 4.5)
        check(`quiet words on ${hue}${state}`, at('--fg-3'), ground, 4.5)
      }
      check(`card edge on ${hue}`, at('--card-edge'), area, 3)
      check(`lit line of ${hue} on the canvas`, at(groupLines[i]!), at('--bg'), 3)
      check(`lit line of ${hue} on its area`, at(groupLines[i]!), area, 3)
    }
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

  it('draws the name of a group in ink on the map, and in the outline', () => {
    expect(paintedWith('src/canvas/GroupNode.module.css', '.name {', 'color')).toBe('--fg')
    expect(paintedWith('src/inspector/view.module.css', '.outlineLabel {', 'color')).toBe('--fg')
  })

  // The name of a thing is full ink. Grey is for what describes it: a summary, a count, a section label.
  const painted = (path: string, selector: string, property: string, token: string) =>
    expect(paintedWith(path, selector, property), `${path}: ${selector} ${property}`).toBe(token)

  it('draws the name of a part in ink on its card, on its far tile and on its far name tag', () => {
    painted('src/canvas/CardNode.module.css', '.label {', 'color', '--fg')
    painted('src/canvas/CardNode.module.css', ':global([data-far]) .tileName {', 'color', '--fg')
    painted('src/canvas/CardNode.module.css', ':global([data-far]) :global(.react-flow__node:hover) .tip,', 'color', '--fg')
  })

  it('draws the name of the board and of each place in ink in the top bar', () => {
    painted('src/app/TopBar.module.css', '.bar .name {', 'color', '--fg')
    painted('src/app/TopBar.module.css', '.bar .tab {', 'color', '--fg')
    painted('src/app/TopBar.module.css', '.bar .tab[aria-current]:not(:disabled) {', 'color', '--fg')
    painted('src/app/TopBar.module.css', '.bar .last {', 'color', '--fg')
  })

  it('draws the names of groups and parts in ink in the Overview and in the sidebar, and their counts and summaries stay grey', () => {
    const overview = 'src/overview/Overview.module.css'
    painted(overview, '.page {', '--name-ink', '--fg')
    painted(overview, '.head[data-group] .headName {', 'color', '--name-ink')
    painted(overview, '.headName {', 'color', '--fg')
    painted(overview, '.name {', 'color', '--fg')
    painted(overview, '.headCount {', 'color', '--fg-3')
    painted(overview, '.summary,', 'color', '--fg-2')
    painted('src/inspector/view.module.css', '.title {', 'color', '--fg')
    painted('src/inspector/view.module.css', '.outlineName {', 'color', '--fg')
    painted('src/inspector/view.module.css', '.outlineCount {', 'color', '--fg-3')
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

  it('has four sizes, two weights and one tracking, and a tighter one for the title', () => {
    expect([...root.matchAll(/--text-[a-z0-9]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['12px', '13px', '14px', '24px'])
    expect([...root.matchAll(/--weight-[a-z]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['400', '600'])
    expect(value('--tracking')).toBe('-0.01em')
    expect(value('--tracking-title')).toBe('-0.03em')
  })

  it('uses the title tracking only with the 24px size, and gives that size nothing else', () => {
    const found: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css') || path === 'src/styles/tokens.css') continue
      for (const [, body] of source.matchAll(/\{([^{}]*)\}/g)) {
        const title = body!.includes('letter-spacing: var(--tracking-title)')
        const big = /font-size:\s*var\(--text-xl\)/.test(body!)
        if (title !== big) found.push(`${path}: ${title ? 'the title tracking without' : 'the 24px size without'} the other`)
      }
      for (const [, tracking] of source.matchAll(/letter-spacing:\s*([^;}]+)/g))
        if (!/^(inherit|var\(--tracking(-title)?\))$/.test(tracking!.trim())) found.push(`${path}: ${tracking}`)
    }
    expect(found).toEqual([])
  })

  it('has one font token for all text, with no italic or bold made up by the browser', () => {
    expect([...root.matchAll(/--font[a-z-]*:\s*([^;]+);/g)].map((m) => m[1])).toEqual(["'Paper Mono', system-ui, sans-serif"])
    expect(readSource('src/index.css')).toMatch(/\nbody\s*\{[^}]*font-family:\s*var\(--font\);[^}]*font-synthesis:\s*none;/)
    expect(readSource('src/index.css')).toMatch(/\nem\s*\{\s*font-synthesis:\s*style;\s*\}/)
  })

  it('underlines every link, and every word that acts, with the one thickness of --underline, and only ins is allowed 1px', () => {
    expect(value('--underline')).toBe('1.5px')
    const found: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css')) continue
      for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*text-decoration:\s*underline[^{}]*)\}/g)) {
        if (/(^|\s)ins\s*$/.test(selector!.trim())) continue
        if (!/text-decoration-thickness:\s*var\(--underline\);/.test(body!)) found.push(`${path}: ${selector!.trim()}`)
      }
      for (const [, thickness] of source.matchAll(/text-decoration-thickness:\s*([^;}]+)/g))
        if (thickness !== 'var(--underline)' && !path.endsWith('RevisionChange.module.css')) found.push(`${path}: ${thickness}`)
    }
    expect(found).toEqual([])
    expect(readSource('src/inspector/RevisionChange.module.css')).toMatch(/\.text ins\s*\{[^}]*text-decoration-thickness:\s*1px;/)
  })

  it('tells code from other text by a small raised ground on code and samp, once, and not by a font', () => {
    expect(value('--code-ground')).toBe('color-mix(in srgb, var(--fg) 8%, transparent)')
    const css = readSource('src/index.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = css.match(/\ncode,\s*samp\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toContain('background: var(--code-ground);')
    expect(rule).toContain('border-radius: var(--radius-xs);')
    expect(rule).toContain('padding: 1px var(--space-1);')
    expect(rule).toContain('box-decoration-break: clone;')
    // Without it the browser draws code in a monospace font of its own.
    expect(rule).toContain('font-family: inherit;')
    const again = sources
      .filter(([path, source]) => path.endsWith('.css') && path !== 'src/index.css' && path !== 'src/styles/tokens.css' && source.includes('--code-ground'))
      .map(([path]) => path)
    expect(again).toEqual([])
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
    expect(radius('src/overview/Overview.module.css', '.fill {')).toBe('--radius-sm')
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
      for (const [, weight] of source.replace(/@font-face\s*\{[^}]*\}/g, '').matchAll(/font-weight:\s*([^;}]+)/g))
        if (!/^(inherit|var\(--weight-[a-z]+\))/.test(weight!)) found.push(`${path}: ${weight}`)
    }
    expect(found).toEqual([])
  })

  // A size or a leading with a number of its own, as `path: value`. Each one is named, and the list can only shrink.
  const OWN_LEADING = [
    'src/app/HowToDialog.module.css: 18px',
    'src/app/SendMenu.module.css: 16px',
    'src/canvas/CardNode.module.css: calc(17px * var(--title-scale, 1))',
    'src/canvas/CardNode.module.css: 18px',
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

// The tiny map that marks a group: its cards, and the rules of its sheet.
describe('group marker', () => {
  const sheet = readSource('src/app/GroupMarker.module.css').replace(/\/\*[\s\S]*?\*\//g, '')

  /** The color of the oklab mix of a hue's mark and white, as `color-mix(in oklab, mark share, white)` makes it. */
  function oklabMixWithWhite(mark: Rgba, share: number): Rgba {
    const [from, to] = [toLab(mark), toLab({ r: 255, g: 255, b: 255, a: 1 })]
    return labToRgb(...([0, 1, 2].map((k) => from[k]! * share + to[k]! * (1 - share)) as [number, number, number]))
  }

  it('gives each hue a card of its own, a bright tint of the mark', () => {
    for (const [i, name] of groupCards.entries()) expect(token(name), name).toBe(`color-mix(in oklab, var(--group-mark-${i + 1}) 62%, white)`)
  })

  it('shows each card bright against the ground of its tile', () => {
    for (const [i, name] of groupCards.entries()) {
      const card = oklabMixWithWhite(parseColor(token(groupMarks[i]!)), 0.62)
      expect(contrastRatio(card, parseColor(token(groupTints[i]!))), `${name} on its tint`).toBeGreaterThanOrEqual(7)
    }
  })

  it('paints a tile from the tokens made for a fill, and never from a line color or a word color', () => {
    const fills = [...sheet.matchAll(/(?:^|[;{\s])(fill|background(?:-color)?)\s*:\s*([^;}]+)/g)].map((m) => m[2]!.trim())
    expect(fills.length).toBeGreaterThan(0)
    for (const value of fills) {
      expect(value, 'a fill').not.toMatch(/--group-line|--group-\d|--fg(?!-4)|-text\b|--accent/)
      expect(value, 'a fill').toMatch(/^(none|Canvas|CanvasText|var\(--(group-mark|group-mark-tint|group-mark-card|yours-tint|yours-ink|fg-4)\))$/)
    }
  })

  it('draws ungrouped GroupMarker tiles at 3:1 or higher against every shell and canvas surface', () => {
    const fill = paintedWith('src/app/GroupMarker.module.css', "[data-form='ungrouped'] .card {", 'fill')
    expect(fill).toBe('--fg-4')
    const tile = parseColor(token(fill))
    for (const ground of ['--bg', '--panel', '--raised'] as const) {
      expect(contrastRatio(tile, parseColor(token(ground))), `${fill} on ${ground}`).toBeGreaterThanOrEqual(3)
    }
    const selectedPanel = over('--accent-tint', parseColor(token('--panel')))
    expect(contrastRatio(tile, selectedPanel), `${fill} on selected panel`).toBeGreaterThanOrEqual(3)
  })

  it('draws the edge of a tile with the outline of its area on the map', () => {
    expect(sheet).toMatch(/\.ground\s*\{[^}]*stroke:\s*var\(--group-edge\)/)
  })

  it('keeps its shape and its dash in forced colors, where no color is left to tell it apart', () => {
    const forced = sheet.slice(sheet.indexOf('@media (forced-colors: active)'))
    expect(forced).toMatch(/stroke:\s*CanvasText/)
    expect(forced).not.toMatch(/stroke-dasharray:\s*none/)
  })
})
