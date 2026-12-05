import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { trackedFiles } from './lib/tracked.ts'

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

function anchorsOf(markdown: string): Set<string> {
  const found = new Set<string>()
  for (const line of markdown.split('\n')) {
    const match = /^#{1,6}\s+(.*)$/.exec(line)
    if (match) found.add(slug((match[1] ?? '').replace(/<[^>]*>/g, '').replace(/[*`]/g, '')))
  }
  return found
}

const links = [...readme.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? '').filter((href) => !/^[a-z][a-z0-9+.-]*:/i.test(href))

describe('README.md', () => {
  it('has relative links and anchors that all resolve', () => {
    expect(links.length).toBeGreaterThan(0)
    for (const href of links) {
      const [path = '', anchor] = href.split('#')
      const target = path === '' ? join(root, 'README.md') : join(root, path)
      expect(existsSync(target), `${href} points at a file that does not exist`).toBe(true)
      if (anchor !== undefined && target.endsWith('.md')) {
        expect(anchorsOf(readFileSync(target, 'utf8')).has(anchor), `${href} points at a heading that does not exist`).toBe(true)
      }
    }
  })

  it('names only source files that exist', () => {
    const paths = [...readme.matchAll(/`((?:src|bin|scripts|e2e|docs|schema)\/[A-Za-z0-9_./-]+\.[a-z]+)`/g)].map((m) => m[1] ?? '')
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) expect(existsSync(join(root, path)), `${path} does not exist`).toBe(true)
  })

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
