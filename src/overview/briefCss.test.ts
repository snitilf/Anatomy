import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./Overview.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The declarations of every rule whose selector names `.section` or `.body` with no other class before it. */
function rulesOf(selector: RegExp): string[] {
  const out: string[] = []
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = (m[1] ?? '').trim()
    if (selector.test(sel)) out.push(m[2] ?? '')
  }
  return out
}

describe('a section of the Overview', () => {
  const sections = rulesOf(/^\.section(\s|$|:|,)/).concat(rulesOf(/^\.body(\s|$|:|,)/))

  it('is a plain block: one hairline on top, and no box', () => {
    expect(sections.length).toBeGreaterThan(0)
    for (const decls of sections) {
      expect(decls, 'a ground of its own').not.toMatch(/(^|[;\s])background(-color)?\s*:/)
      expect(decls, 'a radius of its own').not.toMatch(/border-radius\s*:/)
      expect(decls, 'a shadow of its own').not.toMatch(/box-shadow\s*:/)
      expect(decls, 'a border on every side').not.toMatch(/(^|[;\s])border\s*:/)
      for (const side of ['right', 'bottom', 'left']) expect(decls, `a border on the ${side}`).not.toMatch(new RegExp(`border-${side}\\s*:`))
    }
  })

  it('has a hairline of the one border token on top of its body', () => {
    const body = rulesOf(/^\.body(\s|$|:|,)/).join(';')
    expect(body).toMatch(/border-top\s*:\s*1px solid var\(--border\)/)
  })

  it('keeps Show more as a link button and clamps prose to --measure', () => {
    const moreLink = rulesOf(/^\.moreLink$/).join(';')
    expect(moreLink).not.toMatch(/color\s*:/)
    expect(moreLink).not.toMatch(/text-decoration\s*:/)
    const prose = rulesOf(/^\.prose$/).join(';')
    expect(prose).toMatch(/max-width\s*:\s*var\(--measure\)/)
  })
})
