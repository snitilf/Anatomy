import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { build, type Rolldown } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'
import { OWN_TEXTS } from './lib/notices.ts'

const root = process.cwd()

/**
 * The most that the page may load at start, minified, before compression: the first script and every script it imports
 * statically, because a shared script the bundler splits off still loads before the first paint.
 * `cmdk` and what it needs are only used after the user opens the command menu or a picker, so they load on demand.
 * `chunkSizeWarningLimit` in `vite.config.ts` warns on the first script alone.
 *
 * | Build                         | First load (bytes) | Budget    |
 * | ----------------------------- | ------------------ | --------- |
 * | before the command menu split | 1,027,042          | 1,030,000 |
 * | after the command menu split  | 974,756            | 1,000,000 |
 * | React Flow out of first load  | 898,720            | 920,000   |
 * | Settings menu out of it       | 880,123            | 920,000   |
 * | Board code, Zod, and the      | 442,669            | 448,000   |
 * | toast library out of it       |                    |           |
 */
const FIRST_SCRIPT_BUDGET = 448_000

let entry: Rolldown.OutputChunk
let chunks: Rolldown.OutputChunk[]
let assets: Rolldown.OutputAsset[]

beforeAll(async () => {
  // Vitest sets NODE_ENV to test, and React then ships its larger development build. The budget is for what the user gets.
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  let result: Rolldown.RolldownOutput | Rolldown.RolldownOutput[]
  try {
    result = (await build({ root, mode: 'production', logLevel: 'silent', build: { write: false } })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[]
  } finally {
    if (before === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = before
  }
  const outputs = Array.isArray(result) ? result : [result]
  chunks = outputs.flatMap((o) => o.output).filter((c): c is Rolldown.OutputChunk => c.type === 'chunk')
  assets = outputs.flatMap((o) => o.output).filter((c): c is Rolldown.OutputAsset => c.type === 'asset')
  const found = chunks.find((c) => c.isEntry)
  if (!found) throw new Error('The build has no entry chunk.')
  entry = found
}, 120_000)

/** Every script that the first script loads at start: its static imports, and theirs. */
function loadedAtStart(): Set<string> {
  const seen = new Set<string>()
  const walk = (chunk: Rolldown.OutputChunk) => {
    for (const name of chunk.imports) {
      if (seen.has(name)) continue
      seen.add(name)
      const next = chunks.find((c) => c.fileName === name)
      if (next) walk(next)
    }
  }
  walk(entry)
  return seen
}

/** The source files of the scripts that load at start, and of every script, relative to the root. */
function modulesByLoad(): { atStart: Set<string>; elsewhere: Set<string> } {
  const modules = (chunk: Rolldown.OutputChunk) => chunk.moduleIds.map((id) => relative(root, id).replaceAll('\\', '/'))
  return {
    atStart: new Set([entry, ...chunks.filter((c) => loadedAtStart().has(c.fileName))].flatMap(modules)),
    elsewhere: new Set(chunks.flatMap(modules)),
  }
}

/** Every source file under `dir`, tests left out. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

/** The specifiers of the imports that stay in the built code: not `import type`, and not one that names only types. */
function valueImports(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/^import\s+(type\s+)?(?:([^'"]*?)\s+from\s+)?['"]([^'"]+)['"]/gm)) {
    if (m[1]) continue
    const names = m[2]?.trim()
    const braces = names?.match(/^\{([^}]*)\}$/)
    if (
      braces &&
      braces[1]!
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean)
        .every((n) => n.startsWith('type '))
    )
      continue
    out.push(m[3]!)
  }
  return out
}

const importsZodValue = (text: string) => valueImports(text).includes('zod')

/** The file a relative import names, or undefined for a package. */
function resolveImport(from: string, spec: string): string | undefined {
  if (!spec.startsWith('.')) return undefined
  const base = resolve(dirname(from), spec)
  for (const path of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(path) && statSync(path).isFile()) return path
  }
  return undefined
}

/** Every source file that `file` imports statically, and what those import in turn. */
function staticClosure(file: string): Set<string> {
  const seen = new Set<string>()
  const walk = (current: string) => {
    for (const spec of valueImports(readFileSync(current, 'utf8'))) {
      const next = resolveImport(current, spec)
      if (!next || seen.has(next)) continue
      seen.add(next)
      walk(next)
    }
  }
  walk(file)
  return seen
}

/** The longest plain sentence of a board: a string that stays the same in minified code, and that no other file repeats. */
function marker(path: string): string {
  const strings: string[] = []
  JSON.parse(readFileSync(path, 'utf8'), (_key, value) => {
    if (typeof value === 'string' && /^[A-Za-z0-9 ,.'-]+$/.test(value)) strings.push(value)
    return value
  })
  return strings.sort((a, b) => b.length - a.length)[0]!
}

describe('the first script', () => {
  it('has none of the example boards in it', () => {
    const dir = join(root, 'src/examples')
    const files = readdirSync(dir).filter((f) => f.endsWith('.board.json'))
    expect(files.length).toBeGreaterThanOrEqual(3)
    for (const file of files) {
      const text = marker(join(dir, file))
      expect(text.length, file).toBeGreaterThan(60)
      expect(entry.code.includes(text), `${file} is in the first script`).toBe(false)
      // Each board is in a script of its own, so it loads when the user opens it.
      const own = chunks.find((c) => !c.isEntry && c.code.includes(text))
      expect(own, `${file} has a script of its own`).toBeDefined()
      expect(loadedAtStart().has(own!.fileName), `${file} loads at start`).toBe(false)
    }
  })

  it('has the map outlines of the examples in a script of its own, which loads after the first paint', () => {
    const file = join(root, 'src/app/exampleOutlines.generated.ts')
    // The longest packed line string of the first example: path text that minified code keeps as it is.
    const line = (readFileSync(file, 'utf8').match(/"M[^"]{40,}"/g) ?? []).sort((a, b) => b.length - a.length)[0]!.slice(1, 41)
    expect(line.length).toBe(40)
    expect(entry.code.includes(line), 'the outlines are in the first script').toBe(false)
    const own = chunks.find((c) => !c.isEntry && c.code.includes(line))
    expect(own, 'the outlines have a script of their own').toBeDefined()
    expect(loadedAtStart().has(own!.fileName), 'the outlines load at start').toBe(false)
  })

  it('has no part of the bundled command line tool in it', () => {
    // The usage line of its help text is only in the tool.
    const mark = '<command> [file] [options]'
    const tool = chunks.find((c) => !c.isEntry && c.code.includes(mark))
    expect(tool, 'the tool has a script of its own').toBeDefined()
    expect(entry.code.includes(mark)).toBe(false)
    expect(loadedAtStart().has(tool!.fileName), 'the first script loads the tool at start').toBe(false)
  })

  it('has no map in it: React Flow and the whiteboard tools load when a board opens', () => {
    const mark = 'react-flow__renderer'
    expect(entry.code.includes(mark)).toBe(false)
    const map = chunks.find((c) => !c.isEntry && c.code.includes(mark))
    expect(map, 'the map has a script of its own').toBeDefined()
    expect(loadedAtStart().has(map!.fileName), 'the map loads at start').toBe(false)
  })

  it('has none of the modules that only the map or the Overview page use', () => {
    // One import of one of these from a module of the first script brings the whole module back in, because the bundler puts a module in
    // one script. Code that both need belongs in a module of its own: `mapGeometry.ts`, `framing.ts`, `nearLine.ts`.
    const late = [
      'src/canvas/buildGraph.ts',
      'src/canvas/camera.ts',
      'src/canvas/kinds.ts',
      'src/canvas/labelTint.ts',
      'src/canvas/revisionMarkers.ts',
      'src/whiteboard/geometry.ts',
    ]
    const { atStart, elsewhere } = modulesByLoad()
    for (const module of late) {
      expect(atStart.has(module), `${module} loads at start`).toBe(false)
      expect(elsewhere.has(module), `${module} is in no script`).toBe(true)
    }
  })

  it('has nothing in it that only an open board needs: the board code, Zod, the layout and routing code, and the toast library load on their own scripts', () => {
    // The start screen shows the examples and the recent boards, and it opens a board through `boardCode`, which loads beside the map
    // once the page is idle, or in the click that opens a board. A static import of one of these from a module of the first script
    // brings it back in, whole.
    const late = [
      'node_modules/zod/v4/core/core.js',
      'node_modules/@dagrejs/dagre/dist/dagre.esm.js',
      'node_modules/sonner/dist/index.mjs',
      'node_modules/@base-ui/react/popover/root/PopoverRoot.mjs',
      'src/app/boardScript.ts',
      'src/app/boardState.ts',
      'src/board/schema.ts',
      'src/board/validate.ts',
      'src/canvas/routing.ts',
      'src/inspector/Sidebar.tsx',
      'src/layout/autoLayout.ts',
    ]
    const { atStart, elsewhere } = modulesByLoad()
    for (const module of late) {
      expect(atStart.has(module), `${module} loads at start`).toBe(false)
      expect(elsewhere.has(module), `${module} is in no script`).toBe(true)
    }
  })

  it('has no menu in it: the Help menu and the menu library load when the page is idle', () => {
    // The Help menu is the only menu of the first view, and the menu of Base UI is about 40 KB of the first script.
    // A plain button stands in for it until its script has loaded, so the first view looks and answers the same.
    const late = ['src/app/HelpMenu.tsx', 'node_modules/@base-ui/react/menu/root/MenuRoot.mjs']
    const { atStart, elsewhere } = modulesByLoad()
    for (const module of late) {
      expect(atStart.has(module), `${module} loads at start`).toBe(false)
      expect(elsewhere.has(module), `${module} is in no script`).toBe(true)
    }
  })

  it('runs every schema behind the jitless setting, so the Content Security Policy never sees new Function', () => {
    // Zod compiles a fast parser with `new Function` while a schema is defined, and the page's policy blocks that.
    // The bundler is free to move Zod and the schemas into a script that loads beside the first one and runs before
    // the entry's own body, so the setting travels with them: `src/board/schema.ts` imports `src/board/jitless.ts`
    // before Zod, and every other module that defines a schema imports the board schema first. A script that defines
    // the board schema must carry the setting itself, whichever script it is. `e2e/csp.spec.ts` watches the running
    // page for what a text check could miss.
    const schemaMark = 'documented-intent source needs at least one reference'
    const defining = chunks.filter((c) => c.code.includes(schemaMark))
    expect(defining.length, 'no script defines the board schema').toBeGreaterThan(0)
    for (const chunk of defining) {
      const setting = chunk.code.indexOf('jitless:!0')
      expect(setting, `${chunk.fileName} defines the board schema without turning off Zod's code generation`).toBeGreaterThanOrEqual(0)
      // A script runs from the top, so the setting must come before the schema in it.
      expect(setting, `${chunk.fileName} defines the board schema before it turns off Zod's code generation`).toBeLessThan(chunk.code.indexOf(schemaMark))
    }
  })

  it('has every module that uses Zod import the jitless setting, directly or through the board schema', () => {
    // A module's body runs after everything it imports statically. So a module that defines a schema is safe when the
    // setting, or the board schema that imports it, is somewhere in its static imports, whichever script the bundler
    // puts it in. A new module that imports Zod without either would define its schemas before the setting can run.
    const setting = resolve(root, 'src/board/jitless.ts')
    const boardSchema = resolve(root, 'src/board/schema.ts')
    const users = sourceFiles(join(root, 'src')).filter((file) => file !== setting && importsZodValue(readFileSync(file, 'utf8')))
    expect(users.length, 'modules that use Zod').toBeGreaterThan(3)
    for (const file of users) {
      const closure = staticClosure(file)
      expect(
        closure.has(setting) || closure.has(boardSchema),
        `${relative(root, file)} uses Zod without importing the jitless setting or the board schema`,
      ).toBe(true)
    }
  })

  it('stays under its byte budget, with every script it loads at start', () => {
    const atStart = [...loadedAtStart()].map((name) => chunks.find((c) => c.fileName === name)).filter((c) => c !== undefined)
    const bytes = [entry, ...atStart].reduce((sum, chunk) => sum + Buffer.byteLength(chunk.code), 0)
    expect(bytes, `the page loads ${bytes} bytes of script at start`).toBeLessThanOrEqual(FIRST_SCRIPT_BUDGET)
  })
})

describe('the production build', () => {
  it('holds none of the stand-in folder of the browser tests, which only the e2e build has', () => {
    const holders = [...chunks.map((c) => ({ name: c.fileName, text: c.code })), ...assets.map((a) => ({ name: a.fileName, text: String(a.source) }))]
      .filter((file) => file.text.includes('anatomy:test-folder'))
      .map((file) => file.name)
    expect(holders, 'src/workspace/testFolder.ts must load only when import.meta.env.MODE is e2e').toEqual([])
  })
})

describe('the font', () => {
  it('is never asked for before it is used, because Apple devices use their own', () => {
    const page = String(assets.find((a) => a.fileName === 'index.html')?.source ?? '')
    expect(page).not.toMatch(/as="font"/)
    expect(assets.some((a) => /^assets\/inter-latin-wght-normal-[^/]+\.woff2$/.test(a.fileName))).toBe(true)
  })
})

describe('the license notices of the build', () => {
  const notices = () => String(assets.find((a) => a.fileName === 'THIRD-PARTY-NOTICES.md')?.source ?? '')

  it('name every dependency of the app with its version', () => {
    const { dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(Object.entries(dependencies).filter(([name, version]) => !notices().includes(`## ${name} - ${version} (`))).toEqual([])
  })

  it('have a license text under every package, also one that publishes none', () => {
    const sections = notices()
      .split(/^(?=## \S+ - )/m)
      .slice(1)
      .map((section) => section.split('\n'))
    expect(sections.length).toBeGreaterThan(10)
    expect(sections.filter(([, ...text]) => !text.join('').trim()).map(([heading]) => heading)).toEqual([])
  })

  it('keep a license text of their own only for a package that the app ships', () => {
    const kept = readdirSync(OWN_TEXTS).map((file) => file.replace(/\.txt$/, '').replace('__', '/'))
    expect(kept.filter((name) => !notices().includes(`## ${name} - `))).toEqual([])
  })

  it('hold the text of the icon license, whose paths are copied into the app', () => {
    expect(notices()).toContain('## @phosphor-icons/core - ')
    expect(notices()).toContain('Copyright (c) 2023 Phosphor Icons')
  })

  it('hold the text of the font license, which the font files travel with', () => {
    expect(notices()).toContain('SIL OPEN FONT LICENSE Version 1.1')
    expect(notices()).toContain('The Inter Project Authors')
  })
})
