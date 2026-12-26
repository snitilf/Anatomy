import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { trackedFiles, trackedText } from './lib/tracked.ts'

const root = process.cwd()
const readme = readFileSync(join(root, 'README.md'), 'utf8')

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

/** Every tracked Markdown file, with its text. The tasks of the evaluation set are prompts for an agent and hold no links of the repository. */
const documents = trackedText(root).filter(({ path }) => path.endsWith('.md') && !path.startsWith('eval/tasks/'))

/** The documents that tell a reader or an agent which source files to open. Records and release notes are history, and name files that may be gone. */
const NAMING_SOURCE = [
  'README.md',
  'CLAUDE.md',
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

describe('README.md', () => {
  it('has the "Under the hood" section after "Quick start", and it cites existing source files', () => {
    const quick = readme.indexOf('\n## Quick start\n')
    const start = readme.indexOf('\n## Under the hood\n')
    const end = readme.indexOf('\n## Documentation\n')
    expect(quick).toBeGreaterThan(readme.indexOf('\n## How it works\n'))
    expect(start).toBeGreaterThan(quick)
    expect(end).toBeGreaterThan(start)
    const cited = [...readme.slice(start, end).matchAll(/`((?:src|bin)\/[A-Za-z0-9_./-]+\.[a-z]+)`/g)].map((m) => m[1] ?? '')
    expect(cited.length).toBeGreaterThan(0)
    for (const path of cited) expect(existsSync(join(root, path)), `${path} does not exist`).toBe(true)
  })

  it('names the version of each package that package.json pins', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
    const pinned: Record<string, string> = { ...pkg['dependencies'], ...pkg['devDependencies'] }
    const rows = [...readme.matchAll(/^\| `([^`]+)` \| ([^ |]+) \|/gm)].filter((m) => pinned[m[1] ?? ''] !== undefined)
    expect(rows.length).toBeGreaterThan(10)
    for (const [, name = '', version] of rows) expect(version, `${name} in README.md`).toBe(pinned[name])
  })

  describe('the video under the tagline', () => {
    const img = /<img\b[^>]*>/.exec(readme)?.[0] ?? ''
    const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(img)?.[1] ?? ''

    it('sits in the centered header block, after the link row and the command, and before the description', () => {
      const at = readme.indexOf(img)
      const command = readme.indexOf('\nnpx @snitilf/anatomy\n')
      expect(img).not.toBe('')
      expect(command).toBeGreaterThan(readme.indexOf('[Live demo]('))
      expect(at).toBeGreaterThan(command)
      expect(at).toBeLessThan(readme.indexOf('</div>'))
      expect(at).toBeLessThan(readme.indexOf('Anatomy is a local web app'))
    })

    it('is a sharp animated AVIF that loops and stays under 3 MB', () => {
      const path = attr('src')
      expect(path).toMatch(/^docs\/images\/[a-z-]+\.avif$/)
      expect(existsSync(join(root, path)), `${path} does not exist`).toBe(true)
      const file = readFileSync(join(root, path))
      // The first box is the file type, and its major brand "avis" marks an image sequence.
      expect(file.subarray(4, 8).toString('latin1')).toBe('ftyp')
      expect(file.subarray(8, 12).toString('latin1'), 'the AVIF is not animated').toBe('avis')
      // The image size box holds a version and flags, then the width and the height as 32-bit numbers.
      const ispe = file.indexOf('ispe', 12, 'latin1')
      expect(ispe, 'the AVIF has no image size').toBeGreaterThan(0)
      expect(file.readUInt32BE(ispe + 8), 'the frame is narrower than 1600').toBeGreaterThanOrEqual(1600)
      // The edit list of the sequence repeats when the lowest bit of its flags is set.
      const elst = file.indexOf('elst', 12, 'latin1')
      expect(elst, 'the AVIF has no edit list').toBeGreaterThan(0)
      expect(file.readUIntBE(elst + 5, 3) & 1, 'the sequence does not loop').toBe(1)
      expect(statSync(join(root, path)).size, `${path} is over 3 MB`).toBeLessThan(3 * 1024 * 1024)
    })

    it('has a width, and alt text of one plain sentence', () => {
      expect(Number(attr('width'))).toBeGreaterThan(0)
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
   * The scripts that the table "Working on Anatomy" in README.md leaves out, and why. Every other script has a row.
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

  it('gives every script a row in the README table, or a reason in NOT_IN_TABLE', () => {
    const rows = new Set([...readme.matchAll(/^\| `npm run ([A-Za-z0-9:_-]+)[^`]*` \|/gm)].map((match) => match[1] ?? ''))
    expect(
      [...rows].filter((name) => !scripts.includes(name)),
      'rows for a script that is gone',
    ).toEqual([])
    expect(
      scripts.filter((name) => !rows.has(name) && NOT_IN_TABLE[name] === undefined),
      'add a row to "Working on Anatomy" in README.md',
    ).toEqual([])
    expect(
      Object.keys(NOT_IN_TABLE).filter((name) => rows.has(name) || !scripts.includes(name)),
      'remove these names from NOT_IN_TABLE',
    ).toEqual([])
  })
})
