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

function token(block: Record<string, string>, name: string): string {
  const value = block[name]
  if (!value) throw new Error(`Missing token ${name}`)
  return value
}

/** The tokens both themes share: the last plain `:root` block, which holds `--wash-3` and `--wash-3-2`. */
function extractSharedBlock(): Record<string, string> {
  const open = tokensCss.indexOf('{', tokensCss.lastIndexOf('\n:root {'))
  const close = tokensCss.indexOf('}', open)
  const tokens: Record<string, string> = {}
  for (const match of tokensCss.slice(open + 1, close).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const [, name, value] = match
    if (name && value) tokens[name] = value.trim()
  }
  return tokens
}

const shared = extractSharedBlock()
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
  const css = readSource(path)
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
const groupLines = ['--group-line-1', '--group-line-2', '--group-line-3', '--group-line-4'] as const

type WashShare = '--wash-share' | '--wash-share-2'

// A group wash is the hue of the group at a small share over the ground, as `GroupNode.module.css` draws it.
// Sage takes its own, larger share (`--wash-3` and `--wash-3-2`, shared by both themes), as the rule `[data-hue='3']` sets it.
function washOf(block: Record<string, string>, hue: (typeof groupHues)[number], share: WashShare): Rgba {
  const bg = parseColor(token(block, '--bg'))
  const alpha =
    (hue === '--group-3' ? Number.parseFloat(token(shared, share === '--wash-share' ? '--wash-3' : '--wash-3-2')) : Number.parseFloat(token(block, share))) /
    100
  return composite({ ...parseColor(token(block, hue)), a: alpha }, bg)
}

/** The Sage wash, a ground of its own where text and marks sit. */
const sageWash = (block: Record<string, string>, share: WashShare): Rgba => washOf(block, '--group-3', share)

// Of the four hues, this is the heaviest wash: the one furthest from the ground, where text and marks have the least contrast.
function wash(block: Record<string, string>, share: WashShare): Rgba {
  const bg = parseColor(token(block, '--bg'))
  const washes = groupHues.map((hue) => washOf(block, hue, share))
  return washes.reduce((worst, next) => (contrastRatio(next, bg) > contrastRatio(worst, bg) ? next : worst))
}

describe('light theme surface separation and chroma', () => {
  it('makes a card the lightest surface, one small step above the canvas, with the card edge for the rest', () => {
    const bg = rgbToOklch(parseColor(token(light, '--bg')))
    const raised = rgbToOklch(parseColor(token(light, '--raised')))
    expect(raised.L).toBeGreaterThanOrEqual(0.97)
    expect(raised.L - bg.L).toBeGreaterThanOrEqual(0.015)
    // The lightest step of the scales is close to the canvas, so the edge of a card carries the separation.
    expect(
      contrastRatio(composite(parseColor(token(light, '--card-edge')), parseColor(token(light, '--bg'))), parseColor(token(light, '--bg'))),
    ).toBeGreaterThanOrEqual(3)
  })

  it('draws the card edge at 3:1 against the card and against the canvas, in each theme', () => {
    const failures: string[] = []
    for (const [theme, block] of themes) {
      const edge = parseColor(token(block, '--card-edge'))
      for (const ground of ['--raised', '--bg']) {
        const base = parseColor(token(block, ground))
        const ratio = contrastRatio(composite(edge, base), base)
        if (ratio < 3) failures.push(`${theme}: --card-edge on ${ground} is ${ratio.toFixed(2)}`)
      }
    }
    expect(failures).toEqual([])
  })

  it('keeps the canvas, shell, and frame grounds warm and low-chroma: paper and stone, never yellow', () => {
    const bg = rgbToOklch(parseColor(token(light, '--bg')))
    const panel = rgbToOklch(parseColor(token(light, '--panel')))
    const frame = rgbToOklch(parseColor(token(light, '--frame')))

    expect(bg.C).toBeLessThanOrEqual(0.01)
    expect(panel.C).toBeLessThanOrEqual(0.01)
    expect(frame.C).toBeLessThanOrEqual(0.016)

    // Warm paper hue family.
    expect(bg.H).toBeGreaterThanOrEqual(70)
    expect(bg.H).toBeLessThanOrEqual(105)
    expect(panel.H).toBeGreaterThanOrEqual(70)
    expect(panel.H).toBeLessThanOrEqual(105)
    expect(frame.H).toBeGreaterThanOrEqual(70)
    expect(frame.H).toBeLessThanOrEqual(105)
  })

  it('steps up from the frame to the shell, the canvas, and the cards, in that order', () => {
    const L = (name: string) => rgbToOklch(parseColor(token(light, name))).L
    expect(L('--panel') - L('--frame')).toBeGreaterThanOrEqual(0.05)
    expect(L('--bg') - L('--panel')).toBeGreaterThanOrEqual(0.015)
    expect(L('--raised') - L('--bg')).toBeGreaterThanOrEqual(0.015)
  })

  it('shows a group area, a hover, and a press as a step of their own on the ground under them', () => {
    const L = (color: Rgba) => rgbToOklch(color).L
    const bg = parseColor(token(light, '--bg'))
    expect(L(bg) - L(wash(light, '--wash-share'))).toBeGreaterThanOrEqual(0.02)
    for (const surface of ['--bg', '--panel', '--frame', '--raised'] as const) {
      const base = parseColor(token(light, surface))
      const hover = composite(parseColor(token(light, '--hover')), base)
      const active = composite(parseColor(token(light, '--active')), base)
      // Above the faint 0.05 hover of before, which stepped 0.034 on a card.
      expect(L(base) - L(hover)).toBeGreaterThanOrEqual(0.034)
      expect(L(hover) - L(active)).toBeGreaterThanOrEqual(0.015)
    }
  })
})

describe('accent', () => {
  it('is ink: every accent token is a Graphite step, the text color of its theme, and never a hue', () => {
    const GRAPHITE = 'f8f7f4 ecebe8 d9d7d4 bfbdbb a3a19f 878683 6d6c69 535250 3b3a38 1f1e1c'.split(' ')
    for (const [, block] of themes) {
      for (const name of ['--accent', '--accent-fill', '--accent-text', '--accent-tint', '--focus', '--on-accent']) {
        const { r, g, b } = parseColor(token(block, name))
        const hex = [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')
        expect(GRAPHITE, name).toContain(hex)
      }
      for (const name of ['--accent', '--accent-fill', '--accent-text', '--focus']) expect(token(block, name), name).toBe(token(block, '--fg'))
    }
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

  it('keeps the top bar on text tiers 1 and 2, because it sits on the frame, where tiers 3 and 4 do not hold 4.5:1 on a pressed control', () => {
    const css = readSource('src/app/TopBar.module.css')
    expect(css).not.toContain('var(--fg-3)')
    expect(css).not.toContain('var(--fg-4)')
  })

  it('keeps a selected row apart from a hovered row and from the ground: its fill is nearly twice the hover fill', () => {
    for (const [, block] of themes) {
      const selected = parseColor(token(block, '--accent-tint'))
      const hover = parseColor(token(block, '--hover'))
      expect(selected.a / hover.a).toBeGreaterThanOrEqual(1.79)
      for (const ground of ['--bg', '--panel', '--raised']) {
        const g = parseColor(token(block, ground))
        expect(contrastRatio(composite(selected, g), composite(hover, g)), ground).toBeGreaterThanOrEqual(1.1)
      }
    }
  })

  it('keeps the signal colors in one lightness family per theme, so they read as one set', () => {
    for (const [, block] of themes) {
      const L = ['--yours', '--attention', '--success', '--warning'].map((name) => rgbToOklch(parseColor(token(block, name))).L)
      expect(Math.max(...L) - Math.min(...L)).toBeLessThanOrEqual(0.05)
    }
  })

  it('keeps a group wash quiet: one small step from the canvas, with little chroma', () => {
    for (const [, block] of themes) {
      const bg = parseColor(token(block, '--bg'))
      for (const hue of groupHues) {
        const area = washOf(block, hue, '--wash-share')
        const step = contrastRatio(area, bg)
        expect(step, hue).toBeGreaterThanOrEqual(1.06)
        expect(step, hue).toBeLessThanOrEqual(1.14)
        expect(rgbToOklch(area).C, hue).toBeLessThanOrEqual(0.022)
      }
      // The hairline of an area is neutral: an alpha of the text color, never the hue of the group.
      const edge = parseColor(token(block, '--group-edge'))
      const fg = parseColor(token(block, '--fg'))
      expect([edge.r, edge.g, edge.b]).toEqual([fg.r, fg.g, fg.b])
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
        ['--wash-share', wash(block, '--wash-share')],
        ['--wash-3', sageWash(block, '--wash-share')],
        ['--wash-3-2', sageWash(block, '--wash-share-2')],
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
      for (const hue of groupHues)
        for (const share of ['--wash-share', '--wash-share-2'] as const) grounds.push([`${hue} at ${share}`, washOf(block, hue, share)])
      // The lit line of a group, the path of a walkthrough, the user's line, and the line to a part with no group.
      for (const name of [...groupLines, '--line-strong', '--yours-ink', '--fg'])
        for (const [ground, color] of grounds) {
          const ratio = contrastRatio(parseColor(token(block, name)), color)
          if (ratio < 3) failures.push(`${theme} ${name} on ${ground}: ${ratio.toFixed(2)}`)
        }
    }
    expect(failures).toEqual([])
  })

  it('never gives a group the hue of the user or of the path: sky is always yours, and coral is always the path or what needs the user', () => {
    for (const [, block] of themes) {
      const coral = rgbToOklch(parseColor(token(block, '--attention'))).H
      for (const name of [...groupHues, ...groupLines]) {
        const c = rgbToOklch(parseColor(token(block, name)))
        if (c.C >= 0.03) expect(Math.abs(c.H - coral), name).toBeGreaterThanOrEqual(20)
      }
      const yours = rgbToOklch(parseColor(token(block, '--yours'))).H
      for (const name of [...groupHues, ...groupLines]) {
        const c = rgbToOklch(parseColor(token(block, name)))
        // A neutral has no hue to speak of.
        if (c.C < 0.03) continue
        expect(Math.abs(c.H - yours), name).toBeGreaterThanOrEqual(20)
      }
    }
  })
})

describe('light theme amber tokens', () => {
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
    for (const share of ['--wash-share', '--wash-share-2'] as const) {
      const grounds: Array<[string, Rgba]> = [
        [share, wash(light, share)],
        [`Sage at ${share}`, sageWash(light, share)],
      ]
      for (const [name, ground] of grounds)
        for (const fg of textTokens) {
          const ratio = contrastRatio(parseColor(token(light, fg)), ground)
          if (ratio < 4.5) failures.push(`${fg} on ${name} (${ratio.toFixed(2)}:1)`)
        }
    }
    expect(failures).toEqual([])
  })

  it('keeps the user color at 3:1 on every ground where marks and icons sit', () => {
    const yours = parseColor(token(light, '--yours'))
    const grounds: Array<[string, Rgba]> = [
      ['--bg', parseColor(token(light, '--bg'))],
      ['--panel', parseColor(token(light, '--panel'))],
      ['--raised', parseColor(token(light, '--raised'))],
      ['--wash-share', wash(light, '--wash-share')],
      ['--wash-3', sageWash(light, '--wash-share')],
      ['--wash-3-2', sageWash(light, '--wash-share-2')],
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
    const grounds = ['--bg', '--wash-share', '--wash-share-2', '--wash-3', '--wash-3-2'] as const

    function ground(block: Record<string, string>, name: (typeof grounds)[number]): Rgba {
      if (name === '--bg') return parseColor(token(block, '--bg'))
      if (name === '--wash-3') return sageWash(block, '--wash-share')
      if (name === '--wash-3-2') return sageWash(block, '--wash-share-2')
      return wash(block, name)
    }

    function faded(block: Record<string, string>, ink: string, under: Rgba): Rgba {
      const share = Number.parseFloat(token(block, '--faded-label')) / 100
      return composite({ ...parseColor(token(block, ink)), a: share }, under)
    }

    it('passes 4.5:1 on the ground and on a single and an overlapping group wash, in both themes', () => {
      const failures: string[] = []
      for (const [theme, block] of themes) {
        for (const name of grounds) {
          const under = ground(block, name)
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
        for (const name of grounds) {
          const under = ground(block, name)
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
        const one = Number.parseFloat(token(block, '--wash-share')) / 100
        const two = Number.parseFloat(token(block, '--wash-share-2')) / 100
        expect(1 - (1 - one) ** 2).toBeCloseTo(two, 3)
      }
      const sage = Number.parseFloat(token(shared, '--wash-3')) / 100
      expect(1 - (1 - sage) ** 2).toBeCloseTo(Number.parseFloat(token(shared, '--wash-3-2')) / 100, 3)
      const emphasis = readFileSync(resolve(process.cwd(), 'src/canvas/emphasis.ts'), 'utf8')
      expect(emphasis).toContain('color: color-mix(in srgb, var(--fg-2) var(--faded-label), transparent);')
      expect(emphasis).toContain('color: color-mix(in srgb, var(--yours-text) var(--faded-label), transparent);')
    })
  })

  it('keeps dark theme contrast and values intact', () => {
    // The dark grounds are Graphite 900 and three steps derived from it. The amber is Amber 400 and 200.
    expect(token(dark, '--bg')).toBe('#252420')
    expect(token(dark, '--panel')).toBe('#1f1e1c')
    expect(token(dark, '--frame')).toBe('#1f1e1c')
    expect(token(dark, '--raised')).toBe('#3c3a36')
    expect(token(dark, '--yours')).toBe('#6ba8d9')
    expect(token(dark, '--yours-text')).toBe('#b5ddff')
    expect(token(dark, '--yours-ink')).toBe('#6ba8d9')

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
})

describe('grounds, wells, fields, and tracks', () => {
  it('paints a prompt well that reads as a well on the dialog or popover around it', () => {
    const wells = [
      paintedWith('src/app/HowToDialog.module.css', '.prompt {', 'background'),
      paintedWith('src/app/SendMenu.module.css', '.promptBox {', 'background'),
    ]
    const failures: string[] = []
    for (const [theme, block] of themes) {
      for (const well of wells) {
        const ratio = contrastRatio(parseColor(token(block, well)), parseColor(token(block, '--raised')))
        if (ratio < 1.2) failures.push(`${theme}: ${well} on --raised (${ratio.toFixed(2)}:1)`)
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

  it('draws a segmented track as a step on the shell and the top bar, and its thumb as a step on the track', () => {
    const track = paintedWith('src/app/Segmented.module.css', '.track {', 'background')
    const failures: string[] = []
    for (const [theme, block] of themes) {
      for (const ground of ['--panel', '--frame'] as const) {
        const under = parseColor(token(block, ground))
        const fill = over(block, track, under)
        const step = contrastRatio(fill, under)
        const thumb = contrastRatio(parseColor(token(block, '--raised')), fill)
        if (step < 1.15) failures.push(`${theme}: ${track} on ${ground} (${step.toFixed(2)}:1)`)
        if (thumb < 1.2) failures.push(`${theme}: thumb on ${track} on ${ground} (${thumb.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it('marks the current item of a white menu or tool bar with a fill that stays apart from the hover fill', () => {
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
        if (ratio < 1.18) failures.push(`${theme}: ${fill} on --raised (${ratio.toFixed(2)}:1)`)
      }
    }
    expect(failures).toEqual([])
  })

  it('keeps a 1px ring visible on the canvas, for a raised block or a ringed figure with no fill', () => {
    for (const [, block] of themes) {
      const bg = parseColor(token(block, '--bg'))
      expect(contrastRatio(over(block, '--border', bg), bg)).toBeGreaterThanOrEqual(1.2)
      expect(contrastRatio(over(block, '--border-strong', bg), bg)).toBeGreaterThanOrEqual(1.4)
    }
  })

  it('keeps the dark card a warm grey with little chroma, the same family as the light paper', () => {
    const raised = rgbToOklch(parseColor(token(dark, '--raised')))
    expect(raised.C).toBeLessThanOrEqual(0.012)
    expect(raised.H).toBeGreaterThanOrEqual(70)
    expect(raised.H).toBeLessThanOrEqual(105)
  })
})

describe('the map', () => {
  function mapGrounds(block: Record<string, string>): Array<[string, Rgba]> {
    return [
      ['--raised', parseColor(token(block, '--raised'))],
      ['--bg', parseColor(token(block, '--bg'))],
      ['--wash-share', wash(block, '--wash-share')],
      ['--wash-share-2', wash(block, '--wash-share-2')],
      ['--wash-3', sageWash(block, '--wash-share')],
      ['--wash-3-2', sageWash(block, '--wash-share-2')],
    ]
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
})

describe('the scales', () => {
  // The ten scales of the palette, steps 50 to 900. Every color token is one of these steps, alone or with an alpha.
  const SCALES: Record<string, string> = {
    paper: 'f3f1ec edebe6 d9d7d2 bfbdb9 a3a19d 888681 6d6c67 54524e 3c3a36 252420',
    stone: 'fbf6ed efebe2 dad6cd c1bdb5 a5a199 89867e 6f6b63 56524b 3d3a33 27241d',
    slate: 'f3f7fe e7ebf3 d3d8e0 b9bec6 9da2a9 82868e 6b6f76 4f5359 373b41 21242a',
    graphite: 'f8f7f4 ecebe8 d9d7d4 bfbdbb a3a19f 878683 6d6c69 535250 3b3a38 1f1e1c',
    indigo: 'f4f7ff e4ebfe c9d6fe a5bbff 7e9aff 5b78fa 3a4fd1 3245ac 202e84 10175f',
    sky: 'f0f8fe dbeefe b5ddff 8ec4f1 6ba8d9 4c93c9 3071a1 1e5780 0a3e60 01263f',
    coral: 'fff4f1 ffe4de fec9bd ffa28c ec7e65 e2664b b1432c 8d2e1a 6a1a08 470a01',
    amber: 'fff5e8 ffe7c7 fcd090 e5b46c e0a23a b27901 906102 6f4a03 503400 332001',
    sage: 'ebfde8 def2db cadfc6 aec5ab 90aa8d 6e8a6a 5b7457 445941 2e402c 1a2818',
    crimson: 'fef4f3 ffe4e1 ffc8c3 ffa099 f17771 d95450 c23b3b 912727 6d1216 4a0107',
  }
  const steps = new Set(Object.values(SCALES).flatMap((scale) => scale.split(' ')))

  it('takes every color from a step of the scales, alone or with an alpha', () => {
    const css = readSource('src/styles/tokens.css')
    const strays: string[] = []
    for (const line of css.split('\n')) {
      const name = line.match(/^\s*(--[a-z0-9-]+):/)?.[1]
      if (!name) continue
      for (const [, hex] of line.split('/*')[0]!.matchAll(/#([0-9a-fA-F]{6})\b/g)) {
        if (!steps.has(hex!.toLowerCase())) strays.push(`${name}: #${hex}`)
      }
      for (const [, r, g, b] of line.split('/*')[0]!.matchAll(/rgb\((\d+) (\d+) (\d+)/g)) {
        const hex = [r, g, b].map((n) => Number(n).toString(16).padStart(2, '0')).join('')
        if (!steps.has(hex)) strays.push(`${name}: rgb(${r} ${g} ${b})`)
      }
    }
    expect(strays).toEqual([])
  })
})

// Task C2: four hues for group areas.
describe('group hues', () => {
  it('sets --group-ink and --group-line from the hue by data-hue, and the wash share of Sage from --wash-3', () => {
    const rules = [...tokensCss.matchAll(/\[data-hue='([^']+)'\]\s*\{([^}]*)\}/g)]
    expect(rules.map((m) => m[1])).toEqual(['1', '2', '3', '4'])
    for (const [, hue, body] of rules) {
      const sage = hue === '3' ? ' --wash-share: var(--wash-3); --wash-share-2: var(--wash-3-2);' : ''
      expect(body!.replace(/\s+/g, ' ').trim()).toBe(`--group-ink: var(--group-${hue}); --group-line: var(--group-line-${hue});${sage}`)
    }
  })

  it('tells the four washes apart: any two differ by at least 1.15 (OKLab, times 100) in each theme', () => {
    const lab = (c: Rgba) => {
      const { L, C, H } = rgbToOklch(c)
      return [L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)] as const
    }
    const failures: string[] = []
    for (const [theme, block] of themes) {
      const labs = groupHues.map((hue) => lab(washOf(block, hue, '--wash-share')))
      for (let i = 0; i < labs.length; i++)
        for (let j = i + 1; j < labs.length; j++) {
          const [a, b] = [labs[i]!, labs[j]!]
          const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100
          if (distance < 1.15) failures.push(`${theme}: hue ${i + 1} and hue ${j + 1} (${distance.toFixed(2)})`)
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
      for (const hue of groupHues)
        for (const share of ['--wash-share', '--wash-share-2'] as const) grounds.push([`${hue} at ${share}`, washOf(block, hue, share)])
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

  it('draws the word of the Changed tabs in coral and the Needs you dot in --attention', () => {
    expect(readSource('src/canvas/CardNode.module.css')).toMatch(/\.revision\[data-revision='changed'\]\s*\{[^}]*var\(--attention-text\)/)
    expect(readSource('src/canvas/RelationshipEdge.module.css')).toMatch(/\.revision\[data-edge-revision='changed'\]\s*\{[^}]*var\(--attention-text\)/)
    expect(readSource('src/overview/Overview.module.css')).toMatch(/\.needsDot\s*\{[^}]*border-radius: 50%;[^}]*var\(--attention\)/)
  })
})

describe('surfaces and what holds them up', () => {
  const alphas = (value: string) => [...value.matchAll(/\/ ([\d.]+)\)/g)].map((match) => Number(match[1]))

  it('reads a paper button on the top bar', () => {
    for (const [theme, block] of themes)
      expect(contrastRatio(parseColor(token(block, '--raised')), parseColor(token(block, '--frame'))), theme).toBeGreaterThanOrEqual(1.3)
  })

  it('dims the page behind a dialog without turning it to mud, and the dialog still stands off it', () => {
    expect(parseColor(token(light, '--scrim')).a).toBeLessThanOrEqual(0.2)
    expect(parseColor(token(dark, '--scrim')).a).toBeLessThanOrEqual(0.6)
    for (const [theme, block] of themes) {
      const dimmed = composite(parseColor(token(block, '--scrim')), parseColor(token(block, '--bg')))
      expect(contrastRatio(parseColor(token(block, '--raised')), dimmed), theme).toBeGreaterThanOrEqual(1.4)
    }
  })

  it('keeps every shadow low: at most 0.16 in light and 0.5 in dark', () => {
    for (const [theme, block] of themes)
      for (const name of ['--shadow-float', '--shadow-page', '--card-shadow'])
        for (const alpha of alphas(token(block, name))) expect(alpha, `${theme} ${name}`).toBeLessThanOrEqual(theme === 'dark' ? 0.5 : 0.16)
  })

  it('gives a floating surface an outer edge in dark, where a shadow alone does not show on a card', () => {
    const shadow = token(dark, '--shadow-float')
    expect(shadow).toMatch(/^0 0 0 1px /)
    const raised = parseColor(token(dark, '--raised'))
    const ring = composite({ ...parseColor('#1f1e1c'), a: alphas(shadow)[0]! }, raised)
    expect(contrastRatio(ring, raised)).toBeGreaterThanOrEqual(1.2)
  })

  it('lifts the page off the frame in light only', () => {
    expect(token(dark, '--shadow-page')).toBe('none')
    expect(readSource('src/app/Shell.module.css')).toMatch(/\.panel\s*\{[^}]*box-shadow: var\(--shadow-page\)/)
  })

  it('gives a tooltip the small shadow and the strong edge', () => {
    const css = readSource('src/app/Tip.module.css')
    expect(css).toContain('var(--card-shadow)')
    expect(css).toContain('var(--border-strong)')
    expect(css).not.toContain('--shadow-float')
  })
})

describe('the line tones of the lesson kit', () => {
  // The kit keeps its own small palette, because a lesson also renders outside the app. Its three line tones are steps of the
  // Crimson, Sage and Indigo scales: the 400 step in dark and the 600 step in light, the same weight as the signal colors.
  const TONES = ['--anatomy-red', '--anatomy-green', '--anatomy-blue']
  const DARK = ['#f17771', '#90aa8d', '#7e9aff']
  const LIGHT = ['#c23b3b', '#5b7457', '#3a4fd1']

  it('sets the tones in src/lessons/kit/iso.css to scale steps, dark first and light second', () => {
    const source = readSource('src/lessons/kit/iso.css')
    const found = TONES.map((tone) => [...source.matchAll(new RegExp(`${tone}:(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]!.toLowerCase()))
    expect(found.map((values) => values[0])).toEqual(DARK)
    expect(found.map((values) => values[1])).toEqual(LIGHT)
    expect(found.map((values) => values.length)).toEqual([2, 2, 2])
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
