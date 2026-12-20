import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hex, parseColor } from './lib/color.ts'

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const html = read('index.html')
const tokens = read('src/styles/tokens.css')

/** A color token of `tokens.css`, as `#rrggbb`: the form of the colors that the page paints before its styles load. */
function token(name: string): string {
  const value = new RegExp(`\\s${name}:\\s*([^;]+);`).exec(tokens)?.[1]
  if (!value) throw new Error(`no ${name} in tokens.css`)
  return hex(parseColor(value))
}

/** The coral of the icon of the page. It is not a token: it has to read on the tab bar of the system, which may be light or dark. */
const ICON = '#cf3f27'

const tags = (name: string) => [...html.matchAll(new RegExp(`<${name}\\s[^>]*>`, 'g'))].map((m) => m[0])
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

describe('the icon of the page', () => {
  const icon = tags('link').find((t) => attr(t, 'rel') === 'icon')

  it('is an SVG file that the page links by a path Vite rewrites for a base path', () => {
    expect(icon).toBeDefined()
    expect(attr(icon!, 'type')).toBe('image/svg+xml')
    // An absolute path in the page source: Vite puts the base path in front of it, so the hosted copy finds it under /Anatomy/.
    expect(attr(icon!, 'href')).toMatch(/^\/[\w-]+\.svg$/)
    expect(existsSync(join(root, 'public', attr(icon!, 'href')!.slice(1)))).toBe(true)
  })

  it('does not stay the empty data address of a page with no icon', () => {
    expect(html).not.toContain('href="data:,"')
  })

  it('draws one path in one coral that reads on a light and on a dark tab bar, and an ink mark in the app', () => {
    const svg = read(`public/${attr(icon!, 'href')!.slice(1)}`)
    expect(svg).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    expect(svg).toMatch(/^<svg[^>]*viewBox="0 0 24 24"/)
    // One flat ink and nothing else: no tile, no background, no border, no second part.
    expect([...svg.matchAll(/<(path|rect|circle|ellipse|line|polyline|polygon|g|use)\b/g)].map((m) => m[1])).toEqual(['path'])
    expect(svg).not.toMatch(/stroke/)
    // A tab bar does not always match the color scheme, so the icon has no rule for the scheme.
    expect(svg).not.toMatch(/<style|@media/)
    expect([...new Set([...svg.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toLowerCase()))]).toEqual([ICON])
    expect(read('src/app/BrandMark.tsx')).toContain('fill="var(--fg)"')
    // Nothing in it reaches out: no script, no link, no external image.
    expect(svg).not.toMatch(/<script|href=|url\(|<image|<foreignObject/i)
  })
})

describe('the colors the browser paints before the styles load', () => {
  const metas = (name: string) => tags('meta').filter((t) => attr(t, 'name') === name)

  it('asks for a dark page, so there is no white flash', () => {
    expect(metas('color-scheme').map((m) => attr(m, 'content'))).toEqual(['dark'])
    expect(tokens).toContain('color-scheme: dark;')
  })

  it('has one theme color, the color of the top bar', () => {
    expect(metas('theme-color').map((m) => attr(m, 'content')?.toLowerCase())).toEqual([token('--frame')])
    expect(metas('theme-color')[0]).not.toContain('media=')
  })

  it('installs with the same two colors: the top bar, and the map behind it', () => {
    const manifest = JSON.parse(read('public/manifest.webmanifest')) as Record<string, unknown>
    expect([manifest.theme_color, manifest.background_color]).toEqual([token('--frame'), token('--bg')])
  })
})
