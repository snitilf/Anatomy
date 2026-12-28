import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { filesUnder, parse } from '../../scripts/lib/css.ts'

/*
 * A style that nothing reads is taken out, not kept. `npm run unused` holds the same rule for files and exports, and cannot see
 * inside a style sheet. A class that code reads and no sheet has styles nothing, and the type check does not see it either.
 */
const files = filesUnder(['src'])
const read = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** The code of the product: a class that only a test names styles nothing. */
const product = files.filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$|^src\/test\//.test(path))
const sheets = files.filter((path) => path.endsWith('.module.css'))

/**
 * The classes that the product reads from each sheet: `sheet.name`, `sheet['name']` and `composes`. Any other use of an imported
 * sheet, such as `sheet[name]` or passing it on, may read any of its classes, so it keeps them all.
 */
function readClasses(sources: ReadonlyMap<string, string>): { named: Set<string>; whole: Set<string> } {
  const named = new Set<string>()
  const whole = new Set<string>()
  for (const [path, source] of sources) {
    if (path.endsWith('.css')) {
      for (const d of parse(path, source)) {
        if (d.property !== 'composes') continue
        const [, names = '', from] = /^(.*?)(?:\s+from\s+['"](.*)['"])?$/.exec(d.value) ?? []
        const sheet = from ? join(dirname(path), from) : path
        for (const name of names.split(/\s+/)) named.add(`${sheet} .${name}`)
      }
      continue
    }
    for (const [statement, binding, from] of source.matchAll(/^import (\w+) from '(\..*\.module\.css)'/gm)) {
      const sheet = join(dirname(path), from!)
      const uses = source
        .replace(statement, '')
        .matchAll(new RegExp(`(?<![\\w.'"/-])${binding}\\b(?:\\??\\.([A-Za-z_]\\w*)|\\[\\s*(['"])([\\w-]+)\\2\\s*\\])?`, 'g'))
      for (const [, dot, , bracket] of uses) {
        const name = dot ?? bracket
        if (name) named.add(`${sheet} .${name}`)
        else whole.add(sheet)
      }
    }
  }
  return { named, whole }
}

/** The classes a sheet styles, with the line of the first rule. What `:global(...)` holds is not the sheet's own. */
function styledClasses(path: string, source: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const { selector, line } of parse(path, source)) {
    let own = selector.replace(/\[[^\]]*\]/g, '')
    for (let next = ''; next !== own;) {
      next = own
      own = next.replace(/:global\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '')
    }
    for (const [, name] of own.matchAll(/\.([A-Za-z_][\w-]*)/g)) if (!out.has(name!)) out.set(name!, line)
  }
  return out
}

/** The classes of the sheets that no code reads, as `path:line .name`. */
function unusedClasses(sources: ReadonlyMap<string, string>): string[] {
  const { named, whole } = readClasses(sources)
  return [...sources]
    .filter(([path]) => path.endsWith('.module.css') && !whole.has(path))
    .flatMap(([path, source]) =>
      [...styledClasses(path, source)].filter(([name]) => !named.has(`${path} .${name}`)).map(([name, line]) => `${path}:${line} .${name}`),
    )
}

/** The classes that code or `composes` names and their sheet does not have, as `path .name`. */
function unknownClasses(sources: ReadonlyMap<string, string>): string[] {
  const styled = new Set(
    [...sources].flatMap(([path, source]) => (path.endsWith('.css') ? [...styledClasses(path, source).keys()].map((n) => `${path} .${n}`) : [])),
  )
  return [...readClasses(sources).named].filter((name) => !styled.has(name)).sort()
}

/**
 * The custom properties that are set and never read, as `path:line --name`. A `var(--name)`, or a name in a string such as
 * `getPropertyValue('--name')`, reads one, and `--name-${n}` reads every name that starts so. `library` answers for a property
 * that only a package reads.
 */
function unusedTokens(sources: ReadonlyMap<string, string>, library: (name: string) => boolean): string[] {
  const set = new Map<string, string>()
  const read = new Set<string>()
  const starts = new Set<string>()
  for (const [path, source] of sources) {
    for (const match of source.matchAll(/(?<![\w-])(--[A-Za-z][\w-]*)(\$\{|['"]?\]?\s*:)?/g)) {
      const [, name = '', after] = match
      if (after === '${') starts.add(name)
      else if (!after) read.add(name)
      else if (!set.has(name)) set.set(name, `${path}:${source.slice(0, match.index).split('\n').length}`)
    }
  }
  return [...set]
    .filter(([name]) => !read.has(name) && ![...starts].some((start) => name.startsWith(start)) && !library(name))
    .map(([name, at]) => `${at} ${name}`)
}

/** Whether a package that ships with the app reads the property, such as React Flow its `--xy-` colors. */
function packageReads(): (name: string) => boolean {
  const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> }
  let code: string | undefined
  return (name) => {
    code ??= Object.keys(dependencies)
      // `filesUnder` leaves out `dist`, which is where a package keeps what it ships.
      .flatMap((dependency) =>
        readdirSync(`node_modules/${dependency}`, { recursive: true, encoding: 'utf8' }).map((name) => `node_modules/${dependency}/${name}`),
      )
      .filter((path) => /\.(?:css|m?js)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n')
    return new RegExp(`var\\(\\s*${name}(?![\\w-])`).test(code)
  }
}

describe('a class of a style sheet', () => {
  it('is read by the product, or composed by another class', () => {
    const sources = new Map([...sheets, ...product].map((path) => [path, read(path)]))
    expect(unusedClasses(sources), 'Unused classes: no code reads them. Delete their rules.').toEqual([])
  })

  it('is found when nothing reads it, through dots, brackets, composes and global selectors', () => {
    const sources = new Map([
      ['src/a/a.module.css', ".dot {\n  top: 0;\n}\n.key {\n  composes: base from './b.module.css';\n}\n:global(.other) .dead {\n  top: 0;\n}\n"],
      ['src/a/b.module.css', '.base {\n  top: 0;\n}\n.left {\n  top: 0;\n}\n'],
      ['src/a/c.module.css', '.any {\n  top: 0;\n}\n'],
      ['src/a/a.tsx', "import a from './a.module.css'\nimport c from './c.module.css'\nexport const x = [a.dot, a['key'], c[name]]\n"],
    ])
    expect(unusedClasses(sources)).toEqual(['src/a/a.module.css:8 .dead', 'src/a/b.module.css:5 .left'])
  })
})

describe('a class that is read from a style sheet', () => {
  it('is in that sheet', () => {
    const sources = new Map([...sheets, ...product].map((path) => [path, read(path)]))
    expect(unknownClasses(sources), 'Unknown classes: no rule styles them. Write the rule, or take the name out of the code.').toEqual([])
  })

  it('is found when the sheet lacks it, through dots, brackets and composes, also when the whole sheet is read elsewhere', () => {
    const sources = new Map([
      ['src/a/a.module.css', ".dot {\n  top: 0;\n}\n.key {\n  composes: base from './b.module.css';\n}\n:global(.other) .own {\n  top: 0;\n}\n"],
      ['src/a/b.module.css', '.left {\n  top: 0;\n}\n'],
      ['src/a/a.tsx', "import a from './a.module.css'\nexport const x = [a.dot, a.own, a['gone'], a.lost, a.other, a[name]]\n"],
    ])
    expect(unknownClasses(sources)).toEqual(['src/a/a.module.css .gone', 'src/a/a.module.css .lost', 'src/a/a.module.css .other', 'src/a/b.module.css .base'])
  })
})

describe('a custom property', () => {
  it('is read by the product or by a package that ships with it', () => {
    // The plugins of the build write styles too, and the page has its own. The website reads what a script writes for it.
    const paths = [...product, ...files.filter((path) => path.endsWith('.css')), ...filesUnder(['scripts/lib', 'index.html', 'site'])]
    const sources = new Map(paths.map((path) => [path, read(path)]))
    expect(unusedTokens(sources, packageReads()), 'Unused custom properties: nothing reads them. Delete them.').toEqual([])
  })

  it('is found when nothing reads it, and passes a read by name, by the start of a name and by a package', () => {
    const sources = new Map([
      ['src/a.css', ':root {\n  --used: 1px;\n  --dead: 2px;\n  --line-1: 3px;\n  --theirs: 4px;\n  --asked: 5px;\n  top: var(--used);\n}\n'],
      ['src/a.tsx', "const style = { '--unread': 1 }\nconst line = `var(--line-${n})`\nread('--asked')\n"],
    ])
    expect(unusedTokens(sources, (name) => name === '--theirs')).toEqual(['src/a.css:3 --dead', 'src/a.tsx:1 --unread'])
  })
})
