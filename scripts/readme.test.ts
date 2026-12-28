import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { trackedFiles, trackedText } from './lib/tracked.ts'

const root = process.cwd()
const readme = readFileSync(join(root, 'README.md'), 'utf8')
const contributing = readFileSync(join(root, 'CONTRIBUTING.md'), 'utf8')

/** The anchor GitHub gives a heading: lower case, punctuation dropped, spaces turned into hyphens. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-')
}

/** The text without fenced code blocks, where a bracket and a hash are not a link or a heading. */
function unfenced(markdown: string): string {
  return markdown.replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, '')
}

function anchorsOf(markdown: string): Set<string> {
  const found = new Set<string>()
  for (const line of unfenced(markdown).split('\n')) {
    const match = /^#{1,6}\s+(.*)$/.exec(line)
    if (match) found.add(slug((match[1] ?? '').replace(/<[^>]*>/g, '').replace(/[*`]/g, '')))
  }
  return found
}

/** The relative targets of the links of a Markdown file: inline links and reference definitions. */
function linksOf(markdown: string): string[] {
  const text = unfenced(markdown).replace(/`[^`\n]*`/g, '')
  const inline = [...text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1] ?? '')
  const reference = [...text.matchAll(/^\[[^\]]+\]:\s*(\S+)/gm)].map((m) => m[1] ?? '')
  return [...inline, ...reference].filter((href) => !/^[a-z][a-z0-9+.-]*:/i.test(href))
}

/** The format and the size in pixels that the first bytes of a PNG or a WebP give, or undefined for any other file. */
function pixelsOf(file: Buffer): { format: 'png' | 'webp'; width: number; height: number } | undefined {
  const text = (from: number, to: number) => file.subarray(from, to).toString('latin1')
  // A PNG starts with its signature, and its first chunk holds the width and the height.
  if (text(0, 8) === '\x89PNG\r\n\x1a\n' && text(12, 16) === 'IHDR') return { format: 'png', width: file.readUInt32BE(16), height: file.readUInt32BE(20) }
  if (text(0, 4) !== 'RIFF' || text(8, 12) !== 'WEBP') return undefined
  // The first chunk of a WebP is its extended header, or its lossy or lossless picture. Each holds the size in its own way.
  const chunk = text(12, 16)
  if (chunk === 'VP8X') return { format: 'webp', width: file.readUIntLE(24, 3) + 1, height: file.readUIntLE(27, 3) + 1 }
  if (chunk === 'VP8 ') return { format: 'webp', width: file.readUInt16LE(26) & 0x3fff, height: file.readUInt16LE(28) & 0x3fff }
  if (chunk !== 'VP8L') return undefined
  const sizes = file.readUInt32LE(21)
  return { format: 'webp', width: (sizes & 0x3fff) + 1, height: ((sizes >>> 14) & 0x3fff) + 1 }
}

/** Every tracked Markdown file, with its text. The tasks of the evaluation set are prompts for an agent and hold no links of the repository. */
const documents = trackedText(root).filter(({ path }) => path.endsWith('.md') && !path.startsWith('eval/tasks/'))

/** The documents that tell a reader or an agent which source files to open. Release notes are history, and name files that may be gone. */
const NAMING_SOURCE = [
  ...documents.map(({ path }) => path).filter((path) => path.startsWith('docs/adr/')),
  'README.md',
  'CLAUDE.md',
  'CONTRIBUTING.md',
  'docs/command.md',
  'docs/board-format.md',
  'docs/authoring-guide.md',
  'docs/release-checklist.md',
  'eval/README.md',
]

describe('every Markdown file of the repository', () => {
  it('has relative links and anchors that all resolve, from the folder of the file that holds them', () => {
    expect(documents.length).toBeGreaterThan(20)
    for (const { path, text } of documents) {
      for (const href of linksOf(text)) {
        const [target = '', anchor] = decodeURI(href).split('#')
        const file = target === '' ? join(root, path) : target.startsWith('/') ? join(root, target) : join(root, dirname(path), target)
        expect(existsSync(file), `${path}: ${href} points at a file that does not exist`).toBe(true)
        if (anchor !== undefined && anchor !== '' && file.endsWith('.md')) {
          expect(anchorsOf(readFileSync(file, 'utf8')).has(anchor), `${path}: ${href} points at a heading that does not exist`).toBe(true)
        }
      }
    }
  })

  it('include the README, which links to other documents', () => {
    expect(linksOf(readme).length).toBeGreaterThan(0)
  })

  it('name only source files that exist, in the documents that point a reader at the code', () => {
    let found = 0
    for (const path of NAMING_SOURCE) {
      const text = documents.find((document) => document.path === path)?.text
      expect(text, `${path} is not tracked`).toBeDefined()
      const named = [...(text ?? '').matchAll(/`((?:\.github|src|bin|scripts|e2e|docs|schema|eval|skills)\/[A-Za-z0-9_./-]+\.[a-z]+)`/g)].map((m) => m[1] ?? '')
      for (const file of named) expect(existsSync(join(root, file)), `${path} names ${file}, which does not exist`).toBe(true)
      found += named.length
    }
    expect(found).toBeGreaterThan(0)
  })
})

describe('CONTRIBUTING.md', () => {
  it('has the "Under the hood" section, and it cites existing source files', () => {
    const start = contributing.indexOf('\n## Under the hood\n')
    const end = contributing.indexOf('\n## ', start + 1)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const cited = [...contributing.slice(start, end).matchAll(/`((?:src|bin)\/[A-Za-z0-9_./-]+\.[a-z]+)`/g)].map((m) => m[1] ?? '')
    expect(cited.length).toBeGreaterThan(0)
    for (const path of cited) expect(existsSync(join(root, path)), `${path} does not exist`).toBe(true)
  })
})

describe('the versions of the packages', () => {
  // package.json is the one place that says them. A copy in a document goes stale with the next update.
  const version = /(?<![\d.])\d+\.\d+\.\d+(?![\d.])/g

  it('stand in package.json only, and in neither README.md nor CONTRIBUTING.md', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
    const pinned = Object.values({ ...pkg['dependencies'], ...pkg['devDependencies'] })
    expect(pinned.length).toBeGreaterThan(10)
    // Every pinned version has the form that this test looks for, so none can slip through.
    for (const value of pinned) expect(value.match(version), value).toEqual([value])
    expect(readme.match(version) ?? [], 'README.md').toEqual([])
    expect(contributing.match(version) ?? [], 'CONTRIBUTING.md').toEqual([])
  })
})

describe('README.md', () => {
  describe('the still of the app under the command', () => {
    // The logo at the top is an image too, so the still is found by its folder.
    const img = /<img\b[^>]*\bsrc="docs\/images\/[^>]*>/.exec(readme)?.[0] ?? ''
    const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(img)?.[1] ?? ''

    it('comes after the headline, the command, and the Node version that it needs, and before "Quick start"', () => {
      expect(img).not.toBe('')
      const headline = readme.search(/^#\s|<h1\b/m)
      const command = readme.indexOf('\nnpx @snitilf/anatomy\n')
      const node = readme.search(/\bNode(\.js)? 24\b/)
      const at = readme.indexOf(img)
      expect(headline).toBeGreaterThanOrEqual(0)
      expect(command).toBeGreaterThan(headline)
      expect(node).toBeGreaterThan(headline)
      expect(at).toBeGreaterThan(command)
      expect(at).toBeGreaterThan(node)
      expect(readme.indexOf('\n## Quick start\n')).toBeGreaterThan(at)
    })

    it('is a sharp WebP or PNG of 2880 by 1800 pixels and stays under 400 kB', () => {
      const path = attr('src')
      expect(path).toMatch(/^docs\/images\/[a-z-]+\.(webp|png)$/)
      expect(existsSync(join(root, path)), `${path} does not exist`).toBe(true)
      const file = readFileSync(join(root, path))
      expect(pixelsOf(file), `${path} is not the format that its name says, or has another size`).toEqual({
        format: path.slice(path.lastIndexOf('.') + 1),
        width: 2880,
        height: 1800,
      })
      expect(statSync(join(root, path)).size, `${path} is 400 kB or more`).toBeLessThan(400 * 1000)
    })

    it('has a width of 880, and alt text of one plain sentence', () => {
      expect(attr('width')).toBe('880')
      const alt = attr('alt')
      expect(alt.length).toBeGreaterThan(20)
      expect(alt.endsWith('.')).toBe(true)
      expect(alt.slice(0, -1)).not.toMatch(/[.!?]/)
      expect(alt).not.toMatch(/\b(image|picture|screenshot|video|animation)\b/i)
    })
  })
})

describe('the npm scripts that the docs name', () => {
  const scripts = Object.keys((JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts)

  /**
   * The scripts that the table "Working on Anatomy" in CONTRIBUTING.md leaves out, and why. Every other script has a row.
   * Remove a name here when it gets a row or stops being a script.
   */
  const NOT_IN_TABLE: Record<string, string> = {
    preview: 'the sentence under the table names it',
    typecheck: 'npm run check runs it',
    'format:check': 'npm run check runs it',
    lint: 'npm run check runs it',
    test: 'npm run check runs it',
    'test:watch': 'the watch mode of the unit tests, a habit and not a step',
    anatomy: 'CLAUDE.md names it, for an agent that checks a board in this repository',
    prepare: 'npm runs it after an install, to set up the git hooks',
    'shard-weights': 'the CI layout test names it, for a new browser spec file',
  }

  it('names only scripts that exist, in every tracked Markdown file', () => {
    // The fixture projects of the evaluation are other projects, with scripts of their own.
    const docs = trackedFiles(root).filter((path) => path.endsWith('.md') && !/^eval\/tasks\/[^/]+\/fixture\//.test(path))
    const named: string[] = []
    const missing: string[] = []
    for (const path of docs)
      for (const match of readFileSync(join(root, path), 'utf8').matchAll(/\bnpm run ([A-Za-z0-9:_-]+)/g)) {
        named.push(match[1] ?? '')
        if (!scripts.includes(match[1] ?? '')) missing.push(`${path}: npm run ${match[1]}`)
      }
    expect(named.length).toBeGreaterThan(20)
    expect(missing, 'add the script to package.json, or fix the name in the doc').toEqual([])
  })

  it('gives every script a row in the CONTRIBUTING table, or a reason in NOT_IN_TABLE', () => {
    const rows = new Set([...contributing.matchAll(/^\| `npm run ([A-Za-z0-9:_-]+)[^`]*` \|/gm)].map((match) => match[1] ?? ''))
    expect(
      [...rows].filter((name) => !scripts.includes(name)),
      'rows for a script that is gone',
    ).toEqual([])
    expect(
      scripts.filter((name) => !rows.has(name) && NOT_IN_TABLE[name] === undefined),
      'add a row to "Working on Anatomy" in CONTRIBUTING.md',
    ).toEqual([])
    expect(
      Object.keys(NOT_IN_TABLE).filter((name) => rows.has(name) || !scripts.includes(name)),
      'remove these names from NOT_IN_TABLE',
    ).toEqual([])
  })
})
