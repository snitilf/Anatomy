import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// What the website (site/) says and shows, held against what it is about. `e2e/pages.spec.ts` holds how it behaves.
const root = process.cwd()
const text = (path: string) => readFileSync(join(root, path), 'utf8')
const page = text('site/index.html')

const TITLE = 'Anatomy: see the plan before your agent builds it'
const DESCRIPTION = 'Your coding agent lays out a plan, feature, or whole project as a map. You mark up what should change and send it back.'
const ADDRESS = 'https://snitilf.github.io/Anatomy/'

/** The content of the meta tag with this name or property. */
const meta = (name: string) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(page)?.[1]

/** The width and height that the first bytes of a PNG, or of a WebP with an extended header or a lossless picture, give. */
function pixelsOf(path: string): [number, number] {
  const file = readFileSync(join(root, path))
  if (file.subarray(1, 4).toString('latin1') === 'PNG') return [file.readUInt32BE(16), file.readUInt32BE(20)]
  const chunk = file.subarray(12, 16).toString('latin1')
  if (chunk === 'VP8X') return [file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1]
  expect(chunk, path).toBe('VP8L')
  const sizes = file.readUInt32LE(21)
  return [(sizes & 0x3fff) + 1, ((sizes >>> 14) & 0x3fff) + 1]
}

/** Each picture of the page: its file, and the width and height that the page gives it. */
const pictures = [...page.matchAll(/<(?:img|source)\b[^>]*>/g)].flatMap(([tag]) => {
  const [width, height] = ['width', 'height'].map((name) => Number(new RegExp(`\\b${name}="(\\d+)"`).exec(tag)?.[1]))
  return [...tag.matchAll(/\.\/pictures\/([a-z0-9-]+\.webp)/g)].map((found) => ({ file: `site/pictures/${found[1]}`, width: width!, height: height! }))
})

describe('the website', () => {
  it('has the title, the description, the address and the picture of a shared link', () => {
    expect(page).toContain(`<title>${TITLE}</title>`)
    expect(page).toContain(`<link rel="canonical" href="${ADDRESS}" />`)
    for (const name of ['og:title', 'twitter:title']) expect(meta(name), name).toBe(TITLE)
    for (const name of ['description', 'og:description', 'twitter:description']) expect(meta(name), name).toBe(DESCRIPTION)
    expect(meta('og:url')).toBe(ADDRESS)
    for (const name of ['og:image', 'twitter:image']) expect(meta(name), name).toBe(`${ADDRESS}og.png`)
    expect(meta('twitter:card')).toBe('summary_large_image')
    expect(pixelsOf('site/public/og.png')).toEqual([1200, 630])
    expect([meta('og:image:width'), meta('og:image:height')]).toEqual(['1200', '630'])
  })

  it('wears the same mark as the tab icon', () => {
    const drawn = [...page.matchAll(/<svg viewBox="3\.5 1\.5 17 21"[^>]*>\s*<path[^>]*?\sd="([^"]+)"/g)].map((m) => m[1])
    expect(drawn).toEqual([/\sd="([^"]+)"/.exec(text('public/favicon.svg'))![1]])
  })

  it('has pictures of the size that the page says, each under its limit', () => {
    expect(pictures.length).toBeGreaterThanOrEqual(5)
    for (const { file, width, height } of pictures) {
      const [w, h] = pixelsOf(file)
      expect(Math.abs(w / h - width / height), `${file} has another shape than the page gives it`).toBeLessThan(0.01)
      expect(statSync(join(root, file)).size, file).toBeLessThan(200 * 1000)
    }
  })

  it('names the walkthrough of the example board, and has a picture of each step and a box of each card', () => {
    const board = JSON.parse(text('src/examples/how-claude-code-works.board.json')) as {
      title: string
      components: { id: string }[]
      scenarios: { id: string; title: string; steps: unknown[] }[]
    }
    const walkthrough = board.scenarios.find((s) => s.id === 'fix-a-failing-test')!
    expect(page).toContain(`Example: ${board.title}`)
    expect(page).toContain(`Walkthrough: ${walkthrough.title}, ${walkthrough.steps.length} steps`)
    const frame = JSON.parse(text('site/pictures/frame.json')) as { parts: Record<string, number[]> }
    expect(Object.keys(frame.parts).sort()).toEqual(board.components.map((c) => c.id).sort())
    for (let step = 1; step <= walkthrough.steps.length; step++)
      for (const [name, width] of [
        [`step-${step}`, 2780],
        [`step-${step}-narrow`, 1890],
      ] as const) {
        const file = `site/pictures/${name}.webp`
        expect(pixelsOf(file)[0], file).toBe(width)
        expect(statSync(join(root, file)).size, file).toBeLessThan(200 * 1000)
      }
  })

  it('sends Documentation to a heading that the README has', () => {
    const anchors = [...page.matchAll(/href="https:\/\/github\.com\/snitilf\/Anatomy#([a-z-]+)"/g)].map((m) => m[1])
    expect(anchors.length).toBeGreaterThan(0)
    const headings = [...text('README.md').matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1]!.toLowerCase().replaceAll(' ', '-'))
    for (const anchor of anchors) expect(headings).toContain(anchor)
  })

  it('has no inline script or style, which its policy would refuse', () => {
    expect(page).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i)
    for (const [tag] of page.matchAll(/<script\b[^>]*>/gi)) expect(tag).toMatch(/\ssrc=/i)
  })

  it('is what the Pages workflow builds and publishes', () => {
    const workflow = text('.github/workflows/pages.yml')
    expect(workflow).toContain('- run: npm run build:site\n')
    expect(workflow).toMatch(/path: dist-site\n/)
  })
})
