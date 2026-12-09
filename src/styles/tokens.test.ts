import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Rgba = { r: number; g: number; b: number; a: number }

const TOKENS_PATH = resolve(process.cwd(), 'src/styles/tokens.css')
// Comments are stripped so a note that names an old value or a brace cannot change what the tests read.
const tokensCss = readFileSync(TOKENS_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function extractThemeBlock(selector: string): Record<string, string> {
  const index = tokensCss.indexOf(selector)
  if (index === -1) throw new Error(`Missing selector ${selector} in tokens.css`)
  const open = tokensCss.indexOf('{', index)
  const close = tokensCss.indexOf('}', open)
  if (open === -1 || close === -1) throw new Error(`Unclosed block for ${selector} in tokens.css`)
  const body = tokensCss.slice(open + 1, close)
  const tokens: Record<string, string> = {}
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const [, name, value] = match
    if (name && value) tokens[name] = value.trim()
  }
  return tokens
}

function parseColor(raw: string): Rgba {
  const value = raw.trim()
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    const n = Number.parseInt(value.slice(1), 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
  }
  const rgb = value.match(/^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\)$/)
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: Number(rgb[4]),
    }
  }
  throw new Error(`Unsupported color syntax: ${raw}`)
}

function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1,
  }
}

function mixSrgb(a: Rgba, b: Rgba, weightA: number): Rgba {
  return {
    r: a.r * weightA + b.r * (1 - weightA),
    g: a.g * weightA + b.g * (1 - weightA),
    b: a.b * weightA + b.b * (1 - weightA),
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

function token(block: Record<string, string>, name: string): string {
  const value = block[name]
  if (!value) throw new Error(`Missing token ${name}`)
  return value
}

const light = extractThemeBlock(":root[data-theme='light']")
const dark = extractThemeBlock(":root[data-theme='dark']")
const themes = [
  ['light', light],
  ['dark', dark],
] as const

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
function over(block: Record<string, string>, name: string, ground: Rgba): Rgba {
  return composite(parseColor(token(block, name)), ground)
}

const groupHues = ['--group-1', '--group-2', '--group-3', '--group-4'] as const
const groupMarks = ['--group-mark-1', '--group-mark-2', '--group-mark-3', '--group-mark-4'] as const
const groupTints = ['--group-mark-tint-1', '--group-mark-tint-2', '--group-mark-tint-3', '--group-mark-tint-4'] as const
const groupLines = ['--group-line-1', '--group-line-2', '--group-line-3', '--group-line-4'] as const
const groupCards = ['--group-mark-card-1', '--group-mark-card-2', '--group-mark-card-3', '--group-mark-card-4'] as const

type WashShare = '--wash-share' | '--wash-share-2'

// A group wash is the hue of the group at a small share over the ground, as `GroupNode.module.css` draws it. Each hue has its
// own share (`--wash-N`, and `--wash-N-2` where two areas of the hue overlap), as the rule `[data-hue='N']` sets it.
function washOf(block: Record<string, string>, hue: (typeof groupHues)[number], share: WashShare): Rgba {
  const bg = parseColor(token(block, '--bg'))
  const name = hue.replace('--group-', '--wash-') + (share === '--wash-share' ? '' : '-2')
  return composite({ ...parseColor(token(block, hue)), a: Number.parseFloat(token(block, name)) / 100 }, bg)
}

/** The area of every group, and the place where two areas of it overlap: the grounds that text, marks and lines meet on the map. */
function areas(block: Record<string, string>): Array<[string, Rgba]> {
  return groupHues.flatMap((hue) =>
    (['--wash-share', '--wash-share-2'] as const).map((share): [string, Rgba] => [`${hue} at ${share}`, washOf(block, hue, share)]),
  )
}

describe('the surfaces', () => {
  const grounds = ['--bg', '--panel', '--frame', '--raised'] as const

  it('keeps every surface, line, text and ink neutral: red, green and blue are equal', () => {
    const neutral = [
      ...grounds,
      ...['--hover', '--active', '--border', '--border-strong', '--card-edge', '--scrim'],
      ...['--fg', '--fg-2', '--fg-3', '--fg-4', '--icon'],
      ...['--accent', '--accent-fill', '--accent-text', '--accent-tint', '--on-accent', '--focus'],
    ]
    for (const [theme, block] of themes)
      for (const name of neutral) {
        const { r, g, b } = parseColor(token(block, name))
        expect([r, g, b], `${theme} ${name}`).toEqual([r, r, r])
      }
  })

  it('gives the bar, the sidebar and the cards one white in light, with the canvas a step below', () => {
    for (const name of ['--panel', '--frame', '--raised']) expect(token(light, name), name).toBe('#ffffff')
    const step = rgbToOklch(parseColor(token(light, '--raised'))).L - rgbToOklch(parseColor(token(light, '--bg'))).L
    expect(step).toBeGreaterThanOrEqual(0.014)
    expect(step).toBeLessThanOrEqual(0.02)
  })

  it('steps up in dark from the canvas to the bar and the sidebar, and to the cards, and is never pure black', () => {
    const L = (name: string) => rgbToOklch(parseColor(token(dark, name))).L
    expect(token(dark, '--frame')).toBe(token(dark, '--panel'))
    expect(L('--bg')).toBeGreaterThanOrEqual(0.19)
    expect(L('--panel') - L('--bg')).toBeGreaterThanOrEqual(0.015)
    expect(L('--raised') - L('--panel')).toBeGreaterThanOrEqual(0.025)
  })

  it('draws the card edge at 3:1 against the card, the canvas and the area of every group, in each theme', () => {
    const failures: string[] = []
    for (const [theme, block] of themes) {
      const edge = parseColor(token(block, '--card-edge'))
      const under: Array<[string, Rgba]> = [
        ['--raised', parseColor(token(block, '--raised'))],
        ['--bg', parseColor(token(block, '--bg'))],
        ...groupHues.map((hue): [string, Rgba] => [hue, washOf(block, hue, '--wash-share')]),
      ]
      for (const [name, base] of under) {
        const ratio = contrastRatio(composite(edge, base), base)
        if (ratio < 3) failures.push(`${theme}: --card-edge on ${name} is ${ratio.toFixed(2)}`)
      }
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
    for (const [theme, block] of themes) {
      const bg = parseColor(token(block, '--bg'))
      for (const hue of groupHues) expect(Math.abs(L(bg) - L(washOf(block, hue, '--wash-share'))), `${theme} ${hue}`).toBeGreaterThanOrEqual(0.017)
      for (const surface of grounds) {
        const base = parseColor(token(block, surface))
        const hover = composite(parseColor(token(block, '--hover')), base)
        const active = composite(parseColor(token(block, '--active')), base)
        expect(Math.abs(L(base) - L(hover)), `${theme} ${surface} hover`).toBeGreaterThanOrEqual(0.022)
        expect(Math.abs(L(hover) - L(active)), `${theme} ${surface} press`).toBeGreaterThanOrEqual(0.015)
      }
    }
  })
})

describe('accent', () => {
  it('is ink: the accent, its fill, its words and the focus ring are the text color of the theme, and never a hue', () => {
    for (const [, block] of themes)
      for (const name of ['--accent', '--accent-fill', '--accent-text', '--focus']) expect(token(block, name), name).toBe(token(block, '--fg'))
  })

  it('reads the words of a filled button at 4.5:1, at rest, hovered and pressed', () => {
    for (const [, block] of themes) {
      const fill = parseColor(token(block, '--accent-fill'))
      const bg = parseColor(token(block, '--bg'))
      const on = parseColor(token(block, '--on-accent'))
      // buttons.module.css mixes the fill with the canvas: 88% hovered, 80% pressed.
      for (const share of [1, 0.88, 0.8]) expect(contrastRatio(on, composite({ ...fill, a: share }, bg))).toBeGreaterThanOrEqual(4.5)
    }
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
    for (const [, block] of themes) {
      const selected = parseColor(token(block, '--accent-tint'))
      const hover = parseColor(token(block, '--hover'))
      expect(selected.a / hover.a).toBeGreaterThanOrEqual(2)
      for (const ground of ['--bg', '--panel', '--raised']) {
        const g = parseColor(token(block, ground))
        expect(contrastRatio(composite(selected, g), composite(hover, g)), ground).toBeGreaterThanOrEqual(1.065)
        expect(contrastRatio(composite(selected, g), g), ground).toBeGreaterThanOrEqual(1.13)
      }
    }
  })

  it('keeps the signal colors in one lightness family per theme, so they read as one set', () => {
    for (const [theme, block] of themes) {
      const L = ['--yours', '--attention', '--success', '--warning'].map((name) => rgbToOklch(parseColor(token(block, name))).L)
      // Amber is the light one in both themes: a darker yellow is a brown.
      expect(Math.max(...L) - Math.min(...L), theme).toBeLessThanOrEqual(0.08)
    }
  })

  it('keeps a group area quiet: one small step from the canvas, with little chroma', () => {
    for (const [theme, block] of themes) {
      const bg = parseColor(token(block, '--bg'))
      for (const hue of groupHues) {
        const area = washOf(block, hue, '--wash-share')
        const step = contrastRatio(area, bg)
        expect(step, `${theme} ${hue}`).toBeGreaterThanOrEqual(1.05)
        expect(step, `${theme} ${hue}`).toBeLessThanOrEqual(1.16)
        expect(rgbToOklch(area).C, `${theme} ${hue}`).toBeLessThanOrEqual(0.032)
      }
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
    for (const [theme, block] of themes) {
      const grounds: Array<[string, Rgba]> = [
        ['--bg', parseColor(token(block, '--bg'))],
        ['--panel', parseColor(token(block, '--panel'))],
        ['--frame', parseColor(token(block, '--frame'))],
        ...areas(block),
      ]
      for (const [name, ground] of grounds) {
        const edge = contrastRatio(parseColor(token(block, '--accent')), ground)
        if (edge < 3) failures.push(`${theme}: --accent on ${name} (${edge.toFixed(2)}:1)`)
        const ring = contrastRatio(composite(parseColor(token(block, '--focus')), ground), ground)
        if (ring < 3) failures.push(`${theme}: --focus on ${name} (${ring.toFixed(2)}:1)`)
      }
      const raised = parseColor(token(block, '--raised'))
      const ring = contrastRatio(composite(parseColor(token(block, '--focus')), raised), raised)
      if (ring < 3) failures.push(`${theme}: --focus on --raised (${ring.toFixed(2)}:1)`)
    }
    expect(failures).toEqual([])
  })

  it('keeps every lit line at 3:1 on the ground, on a card, and on the single and overlapping wash of every group', () => {
    const failures: string[] = []
    for (const [theme, block] of themes) {
      const bg = parseColor(token(block, '--bg'))
      const grounds: [string, Rgba][] = [
        ['--bg', bg],
        ['--raised', parseColor(token(block, '--raised'))],
      ]
      grounds.push(...areas(block))
      // The lit line of a group, the path of a walkthrough, the user's line, and the line to a part with no group.
      for (const name of [...groupLines, '--line-strong', '--yours-ink', '--fg'])
        for (const [ground, color] of grounds) {
          const ratio = contrastRatio(parseColor(token(block, name)), color)
          if (ratio < 3) failures.push(`${theme} ${name} on ${ground}: ${ratio.toFixed(2)}`)
        }
    }
    expect(failures).toEqual([])
  })

  it('never gives a group the color of the user, of the path, of a state or of danger, as a mark, as a wash or as a line', () => {
    const failures: string[] = []
    for (const [theme, block] of themes) {
      // A mark is the biggest patch of the hue, so it keeps the widest gap.
      const families = [
        [groupMarks, 12, 8],
        [groupHues, 11.5, 7.5],
        [groupLines, 11.5, 7.5],
      ] as const
      for (const [names, far, near] of families)
        for (const name of names) {
          const color = parseColor(token(block, name))
          const limits = { '--yours': far, '--attention': far, '--line-strong': far, '--danger': far, '--warning': near, '--success': near }
          for (const [other, limit] of Object.entries(limits)) {
            const apart = distance(color, parseColor(token(block, other)))
            if (apart < limit) failures.push(`${theme}: ${name} and ${other} (${apart.toFixed(1)}, at least ${limit})`)
          }
        }
    }
    expect(failures).toEqual([])
  })

  it('keeps every group 20 degrees of hue from coral, and from sky unless it is the cool grey, which has less than half the chroma of sky', () => {
    for (const [theme, block] of themes) {
      const coral = rgbToOklch(parseColor(token(block, '--attention'))).H
      const sky = rgbToOklch(parseColor(token(block, '--yours')))
      for (const name of [...groupMarks, ...groupHues, ...groupLines]) {
        const c = rgbToOklch(parseColor(token(block, name)))
        expect(Math.abs(c.H - coral), `${theme} ${name}`).toBeGreaterThanOrEqual(20)
        if (name.endsWith('4')) expect(c.C, `${theme} ${name}`).toBeLessThan(sky.C / 2)
        else expect(Math.abs(c.H - sky.H), `${theme} ${name}`).toBeGreaterThanOrEqual(20)
      }
    }
  })
})

describe('the sky of the user', () => {
  it('keeps --yours in the sky hue, with enough chroma to read as a color', () => {
    const yours = rgbToOklch(parseColor(token(light, '--yours')))
    expect(yours.H).toBeGreaterThanOrEqual(235)
    expect(yours.H).toBeLessThanOrEqual(255)
    expect(yours.C).toBeGreaterThanOrEqual(0.08)
    expect(yours.C).toBeLessThanOrEqual(0.175)
  })

  it('keeps --yours-text and --yours-ink in the same sky hue range', () => {
    const yoursText = rgbToOklch(parseColor(token(light, '--yours-text')))
    const yoursInk = rgbToOklch(parseColor(token(light, '--yours-ink')))

    expect(yoursText.H).toBeGreaterThanOrEqual(235)
    expect(yoursText.H).toBeLessThanOrEqual(255)
    expect(yoursInk.H).toBeGreaterThanOrEqual(235)
    expect(yoursInk.H).toBeLessThanOrEqual(255)
  })
})

describe('contrast matrix', () => {
  const textTokens = ['--fg', '--fg-2', '--fg-3', '--accent-text', '--yours-text', '--danger'] as const
  const surfaces = ['--bg', '--panel', '--frame', '--raised'] as const
  const fills = [null, '--hover', '--active'] as const
  const tints = [null, '--accent-tint', '--yours-tint', '--danger-tint'] as const

  it('passes 4.5:1 for every light text token on every surface, fill, tint, and combination', () => {
    const failures: string[] = []
    for (const surface of surfaces) {
      const base = parseColor(token(light, surface))
      for (const fill of fills) {
        const withFill = fill ? composite(parseColor(token(light, fill)), base) : base
        for (const tint of tints) {
          // The frame holds the top bar only: no tinted row sits on it, and a pressed control there is labelled in --fg or --fg-2.
          if (surface === '--frame' && tint) continue
          // The fill of a selected row takes the place of the hover and the press fill, and never sits on one.
          if (tint === '--accent-tint' && fill) continue
          const finalBg = tint ? composite(parseColor(token(light, tint)), withFill) : withFill
          for (const fg of textTokens) {
            if (surface === '--frame' && fill === '--active' && fg !== '--fg' && fg !== '--fg-2') continue
            const ratio = contrastRatio(parseColor(token(light, fg)), finalBg)
            if (ratio < 4.5) {
              const label = `${fg} on ${surface}${fill ? `+${fill}` : ''}${tint ? `+${tint}` : ''}`
              failures.push(`${label} (${ratio.toFixed(2)}:1)`)
            }
          }
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('passes 4.5:1 for every light text token on a single and an overlapping group wash', () => {
    const failures: string[] = []
    for (const [name, ground] of areas(light))
      for (const fg of textTokens) {
        const ratio = contrastRatio(parseColor(token(light, fg)), ground)
        if (ratio < 4.5) failures.push(`${fg} on ${name} (${ratio.toFixed(2)}:1)`)
      }
    expect(failures).toEqual([])
  })

  it('keeps the user color at 3:1 on every ground where marks and icons sit', () => {
    const yours = parseColor(token(light, '--yours'))
    const grounds: Array<[string, Rgba]> = [
      ['--bg', parseColor(token(light, '--bg'))],
      ['--panel', parseColor(token(light, '--panel'))],
      ['--raised', parseColor(token(light, '--raised'))],
      ...areas(light),
    ]
    const failures = grounds
      .map(([name, ground]) => [name, contrastRatio(yours, ground)] as const)
      .filter(([, ratio]) => ratio < 3)
      .map(([name, ratio]) => `--yours on ${name} (${ratio.toFixed(2)}:1)`)
    expect(failures).toEqual([])
  })

  it('passes contrast for light UI graphics, button labels, and sticky notes', () => {
    const yoursInk = parseColor(token(light, '--yours-ink'))
    expect(contrastRatio(yoursInk, parseColor(token(light, '--panel')))).toBeGreaterThanOrEqual(3.5)
    expect(contrastRatio(yoursInk, parseColor(token(light, '--bg')))).toBeGreaterThanOrEqual(3.5)
    expect(contrastRatio(yoursInk, parseColor(token(light, '--raised')))).toBeGreaterThanOrEqual(3.5)

    const yours = parseColor(token(light, '--yours'))
    expect(contrastRatio(yours, parseColor(token(light, '--raised')))).toBeGreaterThanOrEqual(3.0)

    const onAccent = parseColor(token(light, '--on-accent'))
    expect(contrastRatio(onAccent, parseColor(token(light, '--accent-fill')))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(onAccent, parseColor(token(light, '--danger-fill')))).toBeGreaterThanOrEqual(4.5)

    const stickyMix = Number.parseFloat(token(light, '--sticky-mix')) / 100
    const stickyBg = mixSrgb(yours, parseColor(token(light, '--raised')), stickyMix)
    expect(contrastRatio(parseColor(token(light, '--fg')), stickyBg)).toBeGreaterThanOrEqual(4.5)
  })

  describe('faded line labels', () => {
    // A faded label keeps its cutout and steps back only by the color of its words: the label ink at `--faded-label`
    // over the cutout. The cutout is the map color with the group areas under the label painted again on it,
    // so it is the ground, one group wash, or two overlapping ones. `--yours-text` fades the same way while a sidebar row is pointed at.
    const inks = ['--fg-2', '--yours-text'] as const
    const grounds = (block: Record<string, string>): Array<[string, Rgba]> => [['--bg', parseColor(token(block, '--bg'))], ...areas(block)]

    function faded(block: Record<string, string>, ink: string, under: Rgba): Rgba {
      const share = Number.parseFloat(token(block, '--faded-label')) / 100
      return composite({ ...parseColor(token(block, ink)), a: share }, under)
    }

    it('passes 4.5:1 on the ground and on a single and an overlapping group wash, in both themes', () => {
      const failures: string[] = []
      for (const [theme, block] of themes) {
        for (const [name, under] of grounds(block)) {
          for (const ink of inks) {
            const ratio = contrastRatio(faded(block, ink, under), under)
            if (ratio < 4.5) failures.push(`${theme}: ${ink} at --faded-label on ${name} (${ratio.toFixed(2)}:1)`)
          }
        }
      }
      expect(failures).toEqual([])
    })

    it('stays clearly behind the labels a walkthrough lights, which use --fg', () => {
      for (const [, block] of themes) {
        expect(Number.parseFloat(token(block, '--faded-label'))).toBeLessThan(100)
        for (const [, under] of grounds(block)) {
          const lit = contrastRatio(parseColor(token(block, '--fg')), under)
          const dimmed = contrastRatio(faded(block, '--fg-2', under), under)
          expect(lit / dimmed).toBeGreaterThanOrEqual(1.75)
        }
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
      for (const [, block] of themes) {
        for (const hue of ['1', '2', '3', '4']) {
          const one = Number.parseFloat(token(block, `--wash-${hue}`)) / 100
          const two = Number.parseFloat(token(block, `--wash-${hue}-2`)) / 100
          expect(1 - (1 - one) ** 2, hue).toBeCloseTo(two, 3)
        }
      }
      const emphasis = readFileSync(resolve(process.cwd(), 'src/canvas/emphasis.ts'), 'utf8')
      expect(emphasis).toContain('color: color-mix(in srgb, var(--fg-2) var(--faded-label), transparent);')
      expect(emphasis).toContain('color: color-mix(in srgb, var(--yours-text) var(--faded-label), transparent);')
    })
  })

  it('keeps dark theme contrast and values intact', () => {
    expect(token(dark, '--bg')).toBe('#161616')
    expect(token(dark, '--panel')).toBe('#1a1a1a')
    expect(token(dark, '--frame')).toBe('#1a1a1a')
    expect(token(dark, '--raised')).toBe('#212121')
    expect(token(dark, '--yours')).toBe('#4cb3f5')
    expect(token(dark, '--yours-text')).toBe('#8fd0ff')
    expect(token(dark, '--yours-ink')).toBe('#4cb3f5')

    const failures: string[] = []
    for (const surface of surfaces) {
      const base = parseColor(token(dark, surface))
      for (const fill of fills) {
        const withFill = fill ? composite(parseColor(token(dark, fill)), base) : base
        for (const fg of textTokens) {
          const ratio = contrastRatio(parseColor(token(dark, fg)), withFill)
          if (ratio < 4.5) {
            failures.push(`${fg} on ${surface}${fill ? `+${fill}` : ''} (${ratio.toFixed(2)}:1)`)
          }
        }
      }
      for (const tint of tints) {
        if (!tint) continue
        const withTint = composite(parseColor(token(dark, tint)), base)
        for (const fg of textTokens) {
          const ratio = contrastRatio(parseColor(token(dark, fg)), withTint)
          if (ratio < 4.5) {
            failures.push(`${fg} on ${surface}+${tint} (${ratio.toFixed(2)}:1)`)
          }
        }
      }
    }
    expect(failures).toEqual([])

    const yoursInk = parseColor(token(dark, '--yours-ink'))
    expect(contrastRatio(yoursInk, parseColor(token(dark, '--panel')))).toBeGreaterThanOrEqual(3.5)
    expect(contrastRatio(yoursInk, parseColor(token(dark, '--raised')))).toBeGreaterThanOrEqual(3.5)

    const onAccent = parseColor(token(dark, '--on-accent'))
    expect(contrastRatio(onAccent, parseColor(token(dark, '--accent-fill')))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(parseColor(token(dark, '--on-danger')), parseColor(token(dark, '--danger-fill')))).toBeGreaterThanOrEqual(4.5)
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
    for (const [theme, block] of themes) {
      const raised = parseColor(token(block, '--raised'))
      for (const well of wells) {
        const ratio = contrastRatio(parseColor(token(block, well)), raised)
        if (ratio < 1.04) failures.push(`${theme}: ${well} on --raised (${ratio.toFixed(2)}:1)`)
      }
      for (const edge of edges) {
        const ratio = contrastRatio(over(block, edge, raised), raised)
        if (ratio < 1.12) failures.push(`${theme}: ${edge} on --raised (${ratio.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it('gives a text field in the sidebar an edge that reads against the shell and the field', () => {
    const fields = [
      ['src/inspector/view.module.css', '.input,'],
      ['src/inspector/notes.module.css', '.textarea {'],
      ['src/inspector/notes.module.css', '.compose {'],
      ['src/inspector/Flow.module.css', '.input {'],
    ] as const
    const failures: string[] = []
    for (const [path, selector] of fields) {
      const field = paintedWith(path, selector, 'background')
      const edge = paintedWith(path, selector, 'border')
      for (const [theme, block] of themes) {
        const fill = parseColor(token(block, field))
        const line = over(block, edge, fill)
        const onShell = contrastRatio(line, parseColor(token(block, '--panel')))
        const onField = contrastRatio(line, fill)
        if (onShell < 1.35 || onField < 1.35)
          failures.push(`${theme}: ${path} ${selector} ${edge} (${onShell.toFixed(2)}:1 on the shell, ${onField.toFixed(2)}:1 on the field)`)
      }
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
    for (const [theme, block] of themes) {
      expect(contrastRatio(parseColor(token(block, '--fg')), parseColor(token(block, '--fg-2')))).toBeGreaterThanOrEqual(1.7)
      for (const ground of ['--panel', '--frame', '--raised'] as const) {
        const under = parseColor(token(block, ground))
        const step = contrastRatio(over(block, fill, under), under)
        const onHover = contrastRatio(over(block, fill, under), over(block, '--hover', under))
        if (step < 1.11) failures.push(`${theme}: ${fill} on ${ground} (${step.toFixed(2)}:1)`)
        if (onHover < 1.04) failures.push(`${theme}: ${fill} against the hover fill on ${ground} (${onHover.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it('marks the current item of a menu or tool bar with a fill that stays apart from the hover fill', () => {
    // The arrow-key row, the picked item, the highlighted menu item, the tool in use, and the active Shape tool. A pointer hover is --hover; these stay.
    const current = [
      paintedWith('src/commands/CommandMenu.module.css', ".item[data-selected='true'] {", 'background'),
      paintedWith('src/inspector/Picker.module.css', ".item[data-selected='true'] {", 'background'),
      paintedWith('src/app/menu.module.css', '.item[data-highlighted] {', 'background'),
      paintedWith('src/whiteboard/Toolbar.module.css', ".button[aria-pressed='true'] {", 'background'),
      paintedWith('src/whiteboard/Toolbar.module.css', '.split[data-active] {', 'background'),
    ]
    const failures: string[] = []
    for (const [theme, block] of themes) {
      const raised = parseColor(token(block, '--raised'))
      for (const fill of current) {
        const ratio = contrastRatio(over(block, fill, raised), raised)
        if (ratio < 1.11) failures.push(`${theme}: ${fill} on --raised (${ratio.toFixed(2)}:1)`)
        const onHover = contrastRatio(over(block, fill, raised), over(block, '--hover', raised))
        if (onHover < 1.04) failures.push(`${theme}: ${fill} against the hover fill (${onHover.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it('uses --accent-tint for selected and current controls, keeping --active for press states', () => {
    const selected = [
      ['src/overview/Overview.module.css', ".selectable:is([aria-current='true'], [data-picked='true']),"],
      ['src/app/TopBar.module.css', '.bar .tab[aria-current]:not(:disabled) {'],
      ['src/app/Segmented.module.css', ".segment[aria-selected='true'],"],
      ['src/commands/CommandMenu.module.css', ".item[data-selected='true'] {"],
      ['src/inspector/Picker.module.css', ".item[data-selected='true'] {"],
      ['src/app/menu.module.css', '.item[data-highlighted] {'],
      ['src/whiteboard/Toolbar.module.css', ".button[aria-pressed='true'] {"],
      ['src/whiteboard/Toolbar.module.css', '.split[data-active] {'],
    ] as const
    for (const [path, selector] of selected) {
      expect(paintedWith(path, selector, 'background'), `${path}: ${selector}`).toBe('--accent-tint')
    }
    for (const [theme, block] of themes) {
      for (const ground of ['--bg', '--panel', '--frame', '--raised'] as const) {
        const under = parseColor(token(block, ground))
        const step = contrastRatio(over(block, '--accent-tint', under), under)
        const onHover = contrastRatio(over(block, '--accent-tint', under), over(block, '--hover', under))
        expect(step, `${theme}: --accent-tint on ${ground}`).toBeGreaterThanOrEqual(1.11)
        expect(onHover, `${theme}: --accent-tint against --hover on ${ground}`).toBeGreaterThanOrEqual(1.04)
      }
    }
  })

  it('keeps a hairline visible on every ground it parts, and the strong one a step above it', () => {
    for (const [theme, block] of themes)
      for (const ground of ['--bg', '--panel', '--raised'] as const) {
        const under = parseColor(token(block, ground))
        const line = contrastRatio(over(block, '--border', under), under)
        const strong = contrastRatio(over(block, '--border-strong', under), under)
        expect(line, `${theme} ${ground}`).toBeGreaterThanOrEqual(1.12)
        expect(strong, `${theme} ${ground}`).toBeGreaterThanOrEqual(1.29)
        expect(strong / line, `${theme} ${ground}`).toBeGreaterThanOrEqual(1.1)
      }
  })
})

describe('the map', () => {
  function mapGrounds(block: Record<string, string>): Array<[string, Rgba]> {
    return [['--raised', parseColor(token(block, '--raised'))], ['--bg', parseColor(token(block, '--bg'))], ...areas(block)]
  }

  it('draws the edge of a selected card at 3:1 against the card fill, the ground, and one or two group washes', () => {
    const edges = [
      paintedWith('src/canvas/CardNode.module.css', '.card[data-highlighted] {', 'border-color'),
      paintedWith('src/canvas/CardNode.module.css', '.card[data-selected] {', 'border-color'),
      paintedWith('src/canvas/CardNode.module.css', '.yoursEdge[data-selected] rect,', 'stroke'),
      paintedWith('src/canvas/CardNode.module.css', ':global(.react-flow__node:focus-visible) .card {', 'border-color'),
      paintedWith('src/canvas/Canvas.module.css', '.canvas :global(.react-flow__edge:focus-visible .react-flow__edge-path) {', 'stroke'),
    ]
    const failures: string[] = []
    for (const [theme, block] of themes) {
      for (const edge of edges) {
        for (const [name, ground] of mapGrounds(block)) {
          const ratio = contrastRatio(parseColor(token(block, edge)), ground)
          if (ratio < 3) failures.push(`${theme}: ${edge} on ${name} (${ratio.toFixed(2)}:1)`)
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('draws the lighter ring of a related card, as emphasis.ts writes it, at 3:1 against the card fill, the ground, and one or two group washes', () => {
    const ring = readSource('src/canvas/emphasis.ts').match(/border-color: color-mix\(in srgb, var\((--[a-z0-9-]+)\) (\d+)%, transparent\)/)
    if (!ring?.[1] || !ring[2]) throw new Error('No ring in emphasis.ts')
    const failures: string[] = []
    for (const [theme, block] of themes) {
      for (const [name, ground] of mapGrounds(block)) {
        const ratio = contrastRatio(composite({ ...parseColor(token(block, ring[1])), a: Number(ring[2]) / 100 }, ground), ground)
        if (ratio < 3) failures.push(`${theme}: ${ring[1]} at ${ring[2]}% on ${name} (${ratio.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it("draws the user's marks (lines, arrowheads, edges, dots, drawings) at 3:1 on the card, the ground, and one or two group washes", () => {
    // A share of amber mixed into a fill (a tile, a sticky note) is a fill, not a mark, and words have their own 4.5:1 tests.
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
    for (const [theme, block] of themes) {
      for (const mark of marks) {
        for (const [name, ground] of mapGrounds(block)) {
          const ratio = contrastRatio(parseColor(token(block, mark)), ground)
          if (ratio < 3) failures.push(`${theme}: ${mark} on ${name} (${ratio.toFixed(2)}:1)`)
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('reads the name on a far-view user-proposed tile at 4.5:1 in both themes', () => {
    const css = readSource('src/canvas/CardNode.module.css')
    const tileRule = css.slice(css.indexOf(':global([data-far]) .card[data-yours] {'))
    const tileBody = tileRule.slice(tileRule.indexOf('{') + 1, tileRule.indexOf('}'))
    const mix = tileBody.match(/background:\s*color-mix\(in srgb,\s*var\(--yours\)\s*(\d+)%,\s*var\(--bg\)\)/)
    if (!mix?.[1]) throw new Error('Missing color-mix background on :global([data-far]) .card[data-yours]')
    const share = Number(mix[1]) / 100
    expect(css).not.toMatch(/:global\(\[data-far\]\)\s+\.card\[data-yours\]\s+\.tileName\b/)
    const textToken = paintedWith('src/canvas/CardNode.module.css', ':global([data-far]) .tileName {', 'color')
    expect(textToken).toBe('--fg')
    for (const [theme, block] of themes) {
      const tile = mixSrgb(parseColor(token(block, '--yours')), parseColor(token(block, '--bg')), share)
      expect(contrastRatio(parseColor(token(block, textToken)), tile), `${theme} far [data-yours] tile`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('the palette', () => {
  // Every color of the app. A color token is one of these, alone or with an alpha, and each of these has a token.
  const QUARTZ: Record<string, string> = {
    'neutrals, light': 'ffffff fafafa ebebeb dddddd 8a8a8a 646464 555555 292929 000000',
    'neutrals, dark': 'ededed b4b4b4 a0a0a0 7a7a7a 707070 383838 2a2a2a 212121 1a1a1a 161616',
    violet: '6a5cf5 d6d0fe 5441d4 8c86ec 272439 9c8ff6',
    yellow: 'f2ab13 fee09c 8f5d06 f3cc52 2b2718 e1c369',
    teal: '1cb394 b4ebdc 0f6f5c 55dcc5 4fd6be 1a2d29 73d2c0',
    'cool grey': '7c99b8 cadcee 7b99b2 4b5d7a b4b9ca 282a31 adb3c6 bac0d2',
    coral: 'cf3f27 c23a22 b0351f ef7e66 ed7b64 f79783',
    sky: '0a74c0 075a98 0a7fd1 4cb3f5 8fd0ff',
    amber: 'b4771e 84570b d9a455 ecc27c',
    sage: '2a8554 1f6e43 6dbe89 88d4ac',
    crimson: 'bb2040 c9263f bb3e49 f28090',
  }
  const steps = new Set(Object.values(QUARTZ).flatMap((family) => family.split(' ')))

  function colorsOf(css: string): Array<[string, string]> {
    const out: Array<[string, string]> = []
    for (const [, name, value] of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      for (const [, hex] of value!.matchAll(/#([0-9a-fA-F]{3,8})\b/g)) out.push([name!, hex!.toLowerCase()])
      for (const [, r, g, b] of value!.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/g))
        out.push([name!, [r, g, b].map((n) => Number(n).toString(16).padStart(2, '0')).join('')])
    }
    return out
  }

  it('takes every color from the palette, alone or with an alpha', () => {
    expect(
      colorsOf(tokensCss)
        .filter(([, hex]) => !steps.has(hex))
        .map(([name, hex]) => `${name}: ${hex}`),
    ).toEqual([])
  })

  it('lists no color that no token uses', () => {
    const used = new Set(colorsOf(tokensCss).map(([, hex]) => hex))
    expect([...steps].filter((hex) => !used.has(hex))).toEqual([])
  })

  it('writes no color in a form that the two checks above do not read', () => {
    expect(tokensCss).not.toMatch(/(hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]|rgba?\(\s*[\d.]+%/)
  })

  it('has one theme attribute: no second palette switch', () => {
    expect(tokensCss).not.toMatch(/data-(palette|hues|system)/)
  })

  it('aligns --icon with --fg-3 and keeps --fg-2 separated from --fg-3 in both themes', () => {
    for (const [theme, block] of themes) {
      expect(token(block, '--icon'), `${theme} --icon`).toBe(token(block, '--fg-3'))
      expect(contrastRatio(parseColor(token(block, '--fg-2')), parseColor(token(block, '--fg-3'))), `${theme} --fg-2/--fg-3`).toBeGreaterThanOrEqual(1.2)
    }
  })

  it('keeps public/favicon.svg synced with light --line-strong', () => {
    const svg = readSource('public/favicon.svg')
    const hex = svg.match(/fill="(#[0-9a-f]{6})"/i)?.[1]?.toLowerCase()
    expect(hex).toBe(token(light, '--line-strong').toLowerCase())
  })

  it('caps dark signal and group OKLCH chroma to prevent high-chroma halation', () => {
    const chroma = (name: string) => rgbToOklch(parseColor(token(dark, name))).C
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
      expect(chroma(name), `dark ${name} chroma`).toBeLessThanOrEqual(0.146)
    }
    expect(chroma('--danger-fill'), 'dark --danger-fill chroma').toBeLessThanOrEqual(0.161)
    for (const name of [...groupMarks, ...groupLines]) {
      expect(chroma(name), `dark ${name} chroma`).toBeLessThanOrEqual(0.15)
    }
  })
})

// Task C2: four hues for group areas.
describe('group hues', () => {
  it('holds the overlap share of each hue at the share of two areas laid over each other: 1 - (1 - share) squared', () => {
    for (const [theme, block] of themes) {
      for (const n of [1, 2, 3, 4]) {
        const one = Number.parseFloat(token(block, `--wash-${n}`)) / 100
        const two = Number.parseFloat(token(block, `--wash-${n}-2`)) / 100
        expect(two * 100, `--wash-${n}-2 in ${theme}`).toBeCloseTo(100 * (1 - (1 - one) ** 2), 2)
      }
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

  it('outlines an area with the mark of its own hue, mixed again where the hue is set', () => {
    const rule = tokensCss.match(/:root,\s*\[data-hue\]\s*\{([^}]*)\}/)?.[1]
    expect(rule?.trim()).toBe('--group-edge: color-mix(in srgb, var(--group-mark) var(--mark-edge-share), transparent);')
    for (const [theme, block] of themes) {
      const share = Number.parseFloat(token(block, '--mark-edge-share')) / 100
      const bg = parseColor(token(block, '--bg'))
      for (const [i, mark] of groupMarks.entries()) {
        const edge = composite({ ...parseColor(token(block, mark)), a: share }, bg)
        // The outline says where an area ends: a step of its own on the canvas and on its wash. The name of the group says which one it is.
        expect(contrastRatio(edge, bg), `${theme} ${mark} on the canvas`).toBeGreaterThanOrEqual(1.6)
        expect(contrastRatio(edge, washOf(block, groupHues[i]!, '--wash-share')), `${theme} ${mark} on its area`).toBeGreaterThanOrEqual(1.5)
      }
    }
  })

  it('tells the four marks apart by at least 10, and the four tints by at least 1.5 (OKLab, times 100), in each theme', () => {
    const failures: string[] = []
    for (const [theme, block] of themes)
      for (const [names, limit] of [
        [groupMarks, 10],
        [groupTints, 1.5],
      ] as const)
        for (let i = 0; i < names.length; i++)
          for (let j = i + 1; j < names.length; j++) {
            const apart = distance(parseColor(token(block, names[i]!)), parseColor(token(block, names[j]!)))
            if (apart < limit) failures.push(`${theme}: ${names[i]} and ${names[j]} (${apart.toFixed(2)})`)
          }
    expect(failures).toEqual([])
  })

  it('keeps a mark bright: no mark is as dark as a line of its hue in light, and every mark is a real color or a clear grey', () => {
    const L = (block: Record<string, string>, name: string) => rgbToOklch(parseColor(token(block, name))).L
    for (const [i, mark] of groupMarks.entries()) {
      expect(L(light, mark) - L(light, groupLines[i]!), mark).toBeGreaterThanOrEqual(0.08)
      expect(L(dark, mark), mark).toBeGreaterThanOrEqual(0.65)
    }
  })

  it('tells the four washes apart: any two differ by at least 1.15 (OKLab, times 100) in each theme', () => {
    const failures: string[] = []
    for (const [theme, block] of themes) {
      const washes = groupHues.map((hue) => washOf(block, hue, '--wash-share'))
      for (let i = 0; i < washes.length; i++)
        for (let j = i + 1; j < washes.length; j++) {
          const apart = distance(washes[i]!, washes[j]!)
          if (apart < 1.15) failures.push(`${theme}: hue ${i + 1} and hue ${j + 1} (${apart.toFixed(2)})`)
        }
    }
    expect(failures).toEqual([])
  })

  it('has no area, label cutout, or preview that still paints a wash from the text color', () => {
    for (const file of [
      'src/canvas/GroupNode.module.css',
      'src/canvas/RelationshipEdge.module.css',
      'src/app/EmptyState.module.css',
      'src/canvas/emphasis.ts',
      'src/export/saveSvg.ts',
    ])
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

  for (const [name, block] of themes) {
    it(`reads every state glyph at 3:1 and every state word at 4.5:1 on every surface and group wash in ${name}`, () => {
      const failures: string[] = []
      // A state sits on a card or the sidebar, and a count or a tab can reach the single or the overlapping wash of any group.
      const grounds: [string, Rgba][] = surfaces.map((surface) => [surface, parseColor(token(block, surface))])
      grounds.push(...areas(block))
      for (const [surface, ground] of grounds) {
        for (const t of glyphTokens) {
          const ratio = contrastRatio(parseColor(token(block, t)), ground)
          if (ratio < 3) failures.push(`${t} on ${surface} (${ratio.toFixed(2)}:1)`)
        }
        for (const t of wordTokens) {
          const ratio = contrastRatio(parseColor(token(block, t)), ground)
          if (ratio < 4.5) failures.push(`${t} on ${surface} (${ratio.toFixed(2)}:1)`)
        }
      }
      expect(failures).toEqual([])
    })

    it(`has a -text step for each hue a state word uses in ${name}`, () => {
      for (const hue of ['--yours', '--attention', '--success', '--warning']) expect(token(block, `${hue}-text`), hue).toBeTruthy()
    })
  }

  it('keeps coral for the walkthrough and what needs the user, and sky for the user, in the tokens', () => {
    for (const [, block] of themes) {
      const coral = rgbToOklch(parseColor(token(block, '--attention'))).H
      const sky = rgbToOklch(parseColor(token(block, '--yours'))).H
      expect(coral).toBeLessThan(60)
      expect(sky).toBeGreaterThan(220)
      expect(sky).toBeLessThan(270)
    }
  })

  it('draws the word of the Changed tabs in coral and the changed-row dot of the Overview in --attention', () => {
    expect(readSource('src/canvas/CardNode.module.css')).toMatch(/\.revision\[data-revision='changed'\]\s*\{[^}]*var\(--attention-text\)/)
    expect(readSource('src/canvas/RelationshipEdge.module.css')).toMatch(/\.revision\[data-edge-revision='changed'\]\s*\{[^}]*var\(--attention-text\)/)
    expect(readSource('src/overview/Overview.module.css')).toMatch(/\.dot\s*\{[^}]*border-radius: 50%;[^}]*var\(--attention\)/)
  })
})

describe('surfaces and what holds them up', () => {
  const alphas = (value: string) => [...value.matchAll(/\/ ([\d.]+)\)/g)].map((match) => Number(match[1]))

  it('shows a button with a ground by its edge, on the bar, on the sidebar and in a dialog', () => {
    expect(paintedWith('src/app/buttons.module.css', '.button {', 'border')).toBe('--border')
    for (const [theme, block] of themes)
      for (const ground of ['--frame', '--panel'] as const) {
        const under = parseColor(token(block, ground))
        expect(contrastRatio(over(block, '--border', under), under), `${theme} ${ground}`).toBeGreaterThanOrEqual(1.19)
      }
  })

  it('dims the page behind a dialog without turning it to mud, and the dialog still stands off it', () => {
    expect(parseColor(token(light, '--scrim')).a).toBeLessThanOrEqual(0.2)
    expect(parseColor(token(dark, '--scrim')).a).toBeLessThanOrEqual(0.6)
    for (const [theme, block] of themes) {
      const dimmed = composite(parseColor(token(block, '--scrim')), parseColor(token(block, '--bg')))
      expect(contrastRatio(parseColor(token(block, '--raised')), dimmed), theme).toBeGreaterThanOrEqual(theme === 'dark' ? 1.23 : 1.4)
    }
  })

  it('keeps the one shadow low: at most 0.16 in light and 0.5 in dark, and no surface at rest wears one', () => {
    for (const [theme, block] of themes) {
      expect(Object.keys(block).filter((name) => name.includes('shadow'))).toEqual(['--shadow-float'])
      for (const alpha of alphas(token(block, '--shadow-float'))) expect(alpha, theme).toBeLessThanOrEqual(theme === 'dark' ? 0.5 : 0.16)
    }
    for (const path of ['src/app/buttons.module.css', 'src/app/Segmented.module.css', 'src/app/Shell.module.css', 'src/app/Tip.module.css'])
      expect(readSource(path), path).not.toContain('--shadow-float')
  })

  it('gives a floating surface an outer edge in dark, where a shadow alone does not show on a card', () => {
    const shadow = token(dark, '--shadow-float')
    expect(shadow).toMatch(/^0 0 0 1px rgb\(0 0 0 \//)
    const raised = parseColor(token(dark, '--raised'))
    const ring = composite({ r: 0, g: 0, b: 0, a: alphas(shadow)[0]! }, raised)
    expect(contrastRatio(ring, raised)).toBeGreaterThanOrEqual(1.15)
  })

  it('gives a tooltip the strong edge and no large shadow', () => {
    const css = readSource('src/app/Tip.module.css')
    expect(css).toContain('var(--border-strong)')
    expect(css).not.toContain('--shadow-float')
  })
})

describe('the line tones of the lesson kit', () => {
  // The kit keeps its own small palette, because a lesson also renders outside the app. Its three line tones are the line colors of the app.
  const TONES = ['--anatomy-red', '--anatomy-green', '--anatomy-blue']
  const DARK = ['#ff7357', '#4fc58a', '#9a8dff']
  const LIGHT = ['#cf3f27', '#247250', '#5441d4']

  it('keeps every other color of the kit neutral: no warm grey is left', () => {
    const source = readSource('src/lessons/kit/iso.css')
    const strays = [...source.matchAll(/(--anatomy-[a-z0-9-]+):(#[0-9a-f]{6})\b/gi)]
      .filter(([, name]) => !TONES.includes(name!))
      .filter(([, , hex]) => hex!.slice(1, 3) !== hex!.slice(3, 5) || hex!.slice(1, 3) !== hex!.slice(5, 7))
    expect(strays.map((m) => m[0])).toEqual([])
  })

  it('draws the three tones at 3:1 on the plate of the lesson, in each theme', () => {
    const plates = { dark: '#161616', light: '#fafafa' }
    const source = readSource('src/lessons/kit/iso.css')
    expect([...source.matchAll(/--anatomy-card:(#[0-9a-f]{6})/gi)].map((m) => m[1])).toEqual([plates.dark, plates.light])
    for (const tone of DARK) expect(contrastRatio(parseColor(tone), parseColor(plates.dark)), tone).toBeGreaterThanOrEqual(3)
    for (const tone of LIGHT) expect(contrastRatio(parseColor(tone), parseColor(plates.light)), tone).toBeGreaterThanOrEqual(3)
  })

  it('sets the tones in src/lessons/kit/iso.css dark first and light second', () => {
    const source = readSource('src/lessons/kit/iso.css')
    const found = TONES.map((tone) => [...source.matchAll(new RegExp(`${tone}:(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]!.toLowerCase()))
    expect(found.map((values) => values[0])).toEqual(DARK)
    expect(found.map((values) => values[1])).toEqual(LIGHT)
    expect(found.map((values) => values.length)).toEqual([2, 2, 2])
  })

  it('reads --anatomy-muted at 4.5:1 on the plate and page in both themes, and keeps corner labels at 12px sentence case', () => {
    const source = readSource('src/lessons/kit/iso.css')
    const darkBlock = source.slice(source.indexOf('.iso{'), source.indexOf('}', source.indexOf('.iso{')))
    const lightBlock = source.slice(source.indexOf('.iso[data-theme="light"]{'), source.indexOf('}', source.indexOf('.iso[data-theme="light"]{')))
    for (const [theme, block] of [
      ['dark', darkBlock],
      ['light', lightBlock],
    ] as const) {
      const muted = block.match(/--anatomy-muted:(#[0-9a-f]{6})\b/i)?.[1]
      const card = block.match(/--anatomy-card:(#[0-9a-f]{6})\b/i)?.[1]
      const page = block.match(/--anatomy-page:(#[0-9a-f]{6})\b/i)?.[1]
      if (!muted || !card || !page) throw new Error(`Missing lesson kit tokens in ${theme}`)
      expect(contrastRatio(parseColor(muted), parseColor(card)), `${theme} --anatomy-muted on --anatomy-card`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(parseColor(muted), parseColor(page)), `${theme} --anatomy-muted on --anatomy-page`).toBeGreaterThanOrEqual(4.5)
    }
    const cornerRule = source.match(/\.iso-plate-corner\{([^}]*)\}/)?.[1] ?? ''
    const fontSize = cornerRule.match(/font-size:\s*([\d.]+)px/)?.[1]
    expect(Number(fontSize)).toBeGreaterThanOrEqual(12)
    expect(source).not.toMatch(/\.iso-plate-corner[^}]*text-transform:\s*uppercase/)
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
    for (const file of ['src/canvas/RelationshipEdge.tsx', 'src/canvas/ManualEdge.tsx']) {
      const source = readSource(file)
      expect(source, file).not.toContain("'var(--line-strong)'")
    }
  })

  it('draws the words of a selected line in the text color, and the words of a line of the user in the color of the user', () => {
    const file = 'src/canvas/RelationshipEdge.module.css'
    expect(paintedWith(file, '.pill[data-selected] {', 'color')).toBe('--fg')
    expect(paintedWith(file, '.pill.mine[data-selected] {', 'color')).toBe('--yours-text')
    expect(paintedWith(file, '.pill[data-edited][data-selected] {', 'color')).toBe('--yours-text')
  })

  it('passes the ink of a line as a token name in the custom property --lit, never a hex or a style element per line', () => {
    expect(readSource('src/canvas/RelationshipEdge.tsx')).toContain("'--lit': data.lit")
    expect(readSource('src/canvas/ManualEdge.tsx')).toContain("'--lit': 'var(--yours-ink)'")
    expect(readSource('src/canvas/buildGraph.ts')).not.toMatch(/lit = [^\n]*#[0-9a-f]{3,6}/i)
  })
})

describe('the pairs that the redesign measured', () => {
  // Every pair of words, marks and lines with the ground under it that the approved prototype was measured on.
  const at = (block: Record<string, string>, name: string) => parseColor(token(block, name))

  for (const [theme, block] of themes) {
    it(`reads the names, words and lines of a group on its area, at rest and under the pointer, in ${theme}`, () => {
      const failures: string[] = []
      const check = (what: string, color: Rgba, ground: Rgba, least: number) => {
        const ratio = contrastRatio(color, ground)
        if (ratio < least) failures.push(`${what}: ${ratio.toFixed(2)}, at least ${least}`)
      }
      for (const [i, hue] of groupHues.entries()) {
        const area = washOf(block, hue, '--wash-share')
        const two = washOf(block, hue, '--wash-share-2')
        // The pointer on an area doubles its wash (GroupNode.module.css).
        for (const [state, ground] of [
          ['', area],
          [', pointer on it', two],
        ] as const) {
          check(`group name on ${hue}${state}`, at(block, '--fg'), ground, 11)
          check(`connection words on ${hue}${state}`, at(block, '--fg-2'), ground, 4.5)
          check(`quiet words on ${hue}${state}`, at(block, '--fg-3'), ground, 4.5)
        }
        check(`card edge on ${hue}`, at(block, '--card-edge'), area, 3)
        check(`lit line of ${hue} on the canvas`, at(block, groupLines[i]!), at(block, '--bg'), 3)
        check(`lit line of ${hue} on its area`, at(block, groupLines[i]!), area, 3)
      }
      for (const ground of ['--panel', '--bg'] as const) {
        check(`--fg on ${ground}`, at(block, '--fg'), at(block, ground), 4.5)
        for (const fill of ['--hover', '--active'] as const) {
          const lit = over(block, fill, at(block, ground))
          for (const ink of ['--fg', '--fg-2', '--fg-3'] as const) check(`${ink} on ${ground} with ${fill}`, at(block, ink), lit, 4.5)
        }
      }
      check('symbol on the sidebar', at(block, '--fg-4'), at(block, '--panel'), 3)
      check('symbol on a card', at(block, '--fg-4'), at(block, '--raised'), 3)
      check('icon on the sidebar', at(block, '--icon'), at(block, '--panel'), 4.5)
      check('words of the user on the sidebar', at(block, '--yours-text'), at(block, '--panel'), 4.5)
      check('mark of the user on the sidebar', at(block, '--yours'), at(block, '--panel'), 3)
      expect(failures).toEqual([])
    })
  }

  it('draws the name of a walkthrough in ink in its bar, and its count stays grey', () => {
    expect(paintedWith('src/scenarios/WalkthroughBar.module.css', '.title', 'color')).toBe('--fg')
    expect(paintedWith('src/scenarios/WalkthroughBar.module.css', '.count', 'color')).toBe('--fg-3')
  })

  it('draws the name of a group in ink on the map, in the outline and in the file that is exported', () => {
    expect(paintedWith('src/canvas/GroupNode.module.css', '.name {', 'color')).toBe('--fg')
    expect(paintedWith('src/inspector/view.module.css', '.outlineLabel {', 'color')).toBe('--fg')
    expect(readSource('src/export/boardSvg.ts')).toMatch(/wrap\(g\.label[^\n]*fill: p\.text \}/)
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

  it('has four sizes, two weights and one tracking', () => {
    expect([...root.matchAll(/--text-[a-z0-9]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['12px', '13px', '14px', '24px'])
    expect([...root.matchAll(/--weight-[a-z]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['400', '500'])
    expect(value('--tracking')).toBe('-0.15px')
  })

  it('has radii of 4, 8, 12 and 16, and a pill', () => {
    expect([...root.matchAll(/--radius-[a-z]+:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['4px', '8px', '12px', '16px', '999px'])
  })

  it('rounds each kind of thing one way: a map card 12, an area, a card and a dialog 16, a menu 12, and a button with a ground a pill', () => {
    const radius = (path: string, selector: string) => paintedWith(path, selector, 'border-radius')
    expect(radius('src/canvas/CardNode.module.css', '.card {')).toBe('--radius-md')
    expect(radius('src/canvas/GroupNode.module.css', '.area {')).toBe('--radius-lg')
    for (const path of ['Modal', 'HowToDialog', 'ShortcutsDialog', 'SendMenu']) {
      const selector = path === 'SendMenu' ? '.panel {' : '.dialog {'
      expect(radius(`src/app/${path}.module.css`, selector), path).toBe('--radius-lg')
    }
    expect(radius('src/lessons/LessonDialog.module.css', '.dialog {')).toBe('--radius-lg')
    expect(radius('src/commands/CommandMenu.module.css', '.root {')).toBe('--radius-lg')
    expect(radius('src/app/menu.module.css', '.popup {')).toBe('--radius-md')
    expect(radius('src/app/buttons.module.css', '.button {')).toBe('--radius-pill')
    for (const flat of ['.icon {', '.quiet {', '.link {']) expect(radius('src/app/buttons.module.css', flat), flat).toBe('--radius-sm')
  })

  it('rounds no corner and sets no weight with a number of its own, outside the lessons', () => {
    const found: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css') || path.startsWith('src/lessons/') || path === 'src/styles/tokens.css') continue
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
    'src/canvas/CardNode.module.css: 18px',
    'src/canvas/CardNode.module.css: calc(17px * var(--title-scale, 1))',
    'src/canvas/RelationshipEdge.module.css: calc(16px * var(--label-scale, 1))',
    'src/whiteboard/Editor.module.css: 18px !important',
  ]

  it('sets every font size from a type token, and a leading of its own only where it is named, outside the lessons', () => {
    // A number inside a token, or in the fallback of one, is the token's. A leading of 1 sets no leading at all, for one glyph.
    const own = (value: string) => /(?<![-\w])\d/.test(value.replace(/var\(--[a-z0-9-]+(?:,[^()]*)?\)/g, ''))
    const sizes: string[] = []
    const leadings: string[] = []
    for (const [path, source] of sources) {
      if (!path.endsWith('.css') || path.startsWith('src/lessons/') || path === 'src/styles/tokens.css') continue
      for (const [, size] of source.matchAll(/(?<![-\w])font(?:-size)?:\s*([^;}]+)/g)) if (own(size!.trim())) sizes.push(`${path}: ${size!.trim()}`)
      for (const [, leading] of source.matchAll(/(?<![-\w])line-height:\s*([^;}]+)/g)) {
        if (own(leading!.trim()) && leading!.trim() !== '1') leadings.push(`${path}: ${leading!.trim()}`)
      }
    }
    expect(sizes).toEqual([])
    expect(leadings.sort()).toEqual([...OWN_LEADING].sort())
  })

  it('has one palette: a theme is the only choice, and no attribute picks another set of colors', () => {
    expect(sources.filter(([, source]) => /data-palette|dataset\.palette/.test(source)).map(([path]) => path)).toEqual([])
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
    const gam = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)))
    const [L1, a1, b1] = toLab(mark)
    const [L2, a2, b2] = toLab({ r: 255, g: 255, b: 255, a: 1 })
    const L = L1 * share + L2 * (1 - share)
    const a = a1 * share + a2 * (1 - share)
    const b = b1 * share + b2 * (1 - share)
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
    return {
      r: gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      g: gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      b: gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
      a: 1,
    }
  }

  it('gives each hue a card of its own: white in light, a bright tint of the mark in dark', () => {
    for (const [i, name] of groupCards.entries()) {
      expect(parseColor(token(light, name)), `light ${name}`).toEqual({ r: 255, g: 255, b: 255, a: 1 })
      expect(token(dark, name), `dark ${name}`).toBe(`color-mix(in oklab, var(--group-mark-${i + 1}) 62%, white)`)
    }
  })

  it('shows each card against the ground of its tile: a step in light, and bright on dark', () => {
    for (const [i, name] of groupCards.entries()) {
      const tint = parseColor(token(light, groupTints[i]!))
      expect(contrastRatio(parseColor(token(light, name)), tint), `light ${name} on its tint`).toBeGreaterThanOrEqual(1.25)
      const darkCard = oklabMixWithWhite(parseColor(token(dark, groupMarks[i]!)), 0.62)
      expect(contrastRatio(darkCard, parseColor(token(dark, groupTints[i]!))), `dark ${name} on its tint`).toBeGreaterThanOrEqual(7)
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
    for (const [theme, block] of themes) {
      const tile = parseColor(token(block, fill))
      for (const ground of ['--bg', '--panel', '--raised'] as const) {
        expect(contrastRatio(tile, parseColor(token(block, ground))), `${theme} ${fill} on ${ground}`).toBeGreaterThanOrEqual(3)
      }
      const selectedPanel = over(block, '--accent-tint', parseColor(token(block, '--panel')))
      expect(contrastRatio(tile, selectedPanel), `${theme} ${fill} on selected panel`).toBeGreaterThanOrEqual(3)
    }
  })

  it("draws the edge of a tile with the outline of its area on the map, and the user's parts in the color of the user", () => {
    expect(sheet).toMatch(/\.ground\s*\{[^}]*stroke:\s*var\(--group-edge\)/)
    expect(sheet).toMatch(/\[data-form='yours'\][^{]*\.ground\s*\{[^}]*stroke:\s*var\(--yours-ink\)/)
  })

  it('keeps its shape and its dash in forced colors, where no color is left to tell it apart', () => {
    const forced = sheet.slice(sheet.indexOf('@media (forced-colors: active)'))
    expect(forced).toMatch(/stroke:\s*CanvasText/)
    expect(forced).not.toMatch(/stroke-dasharray:\s*none/)
  })
})
