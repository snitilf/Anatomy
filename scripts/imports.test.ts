import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'

/**
 * The modules of the app: one row per folder under `src/`, what it owns, and what it may import.
 * The test below reads every file of `src/` and fails when an import is not in its row, and when a row lists something
 * that no file imports any more, so the table always says what the code does.
 *
 * A pure module holds logic without React: the app, the `anatomy` tool in Node, and the unit tests all run it.
 * A pure module imports only pure modules, so a lower module never reaches up into the screen.
 * The few places where a pure module does reach up are named in `exceptions`, file by file, with the reason.
 * They can only go away: an exception that no longer happens fails the test.
 *
 * Test code is free: `*.test.ts(x)`, `src/test/`, and the helpers in `TEST_HELPERS`, which only test code may import.
 */
type Folder =
  | '.'
  | 'app'
  | 'board'
  | 'canvas'
  | 'cli'
  | 'commands'
  | 'examples'
  | 'feedback'
  | 'icons'
  | 'inspector'
  | 'layer'
  | 'layout'
  | 'notes'
  | 'overview'
  | 'scenarios'
  | 'status'
  | 'styles'
  | 'test'
  | 'text'
  | 'util'
  | 'whiteboard'
  | 'workspace'

interface Exception {
  /** The file that imports, from the root of the repository. */
  readonly file: string
  /** The files it may import although its row does not list their folder. */
  readonly imports: readonly string[]
  readonly reason: string
}

interface Module {
  readonly owns: string
  readonly pure: boolean
  /** The other folders of `src/` that its files import. */
  readonly folders: readonly Folder[]
  /** The npm packages that its files import. */
  readonly packages: readonly string[]
  /** Files outside `src/` that its files import, as text. */
  readonly files?: readonly string[]
  readonly exceptions?: readonly Exception[]
}

const MODULES: Record<Folder, Module> = {
  '.': {
    owns: 'The entry: `main.tsx` starts the app, `App.tsx` picks the folder access, and `index.css` loads the tokens.',
    pure: false,
    folders: ['app', 'styles', 'util', 'workspace'],
    packages: ['@fontsource-variable/inter', 'react', 'react-dom'],
  },
  board: {
    owns: 'Board schema (including `responses`), validation with problem codes and hints, the warnings only the `anatomy` tool shows, schema key order, JSON Schema export, and the setting that keeps Zod from compiling code.',
    pure: true,
    folders: ['util'],
    packages: ['zod'],
  },
  layout: {
    owns: "Geometry, the layered layout, card sizes, push apart, and a rect per card from the user's positions and sizes.",
    pure: true,
    folders: ['board', 'util'],
    packages: ['@dagrejs/dagre'],
    exceptions: [
      {
        file: 'src/layout/autoLayout.ts',
        imports: ['src/canvas/crossings.ts', 'src/canvas/labelPlacement.ts', 'src/canvas/textMeasure.ts'],
        reason:
          'The layout measures labels and counts line crossings with the label placement, the text measure, and the router of the map. Those are pure, but they and their helpers are about 2,500 lines in src/canvas/, so moving them is its own change.',
      },
      {
        file: 'src/layout/cards.ts',
        imports: ['src/canvas/textMeasure.ts'],
        reason: 'A card is as tall as its text, so its size counts the lines of a name and a sentence with the same table of widths as the labels.',
      },
      {
        file: 'src/layout/beside.ts',
        imports: ['src/canvas/labelPlacement.ts', 'src/canvas/textMeasure.ts'],
        reason: 'It sizes a label beside a card with the same label placement and text measure as autoLayout.ts.',
      },
    ],
  },
  layer: {
    owns: 'User layer schema, every edit as a pure function, fingerprints, board comparison, note status, the counts of a review round, export files.',
    pure: true,
    folders: ['board', 'layout'],
    packages: ['zod'],
  },
  feedback: {
    owns: 'The `anatomy-feedback` format and the pure builder that turns a layer into feedback.',
    pure: true,
    folders: ['board', 'layer', 'layout'],
    packages: [],
    exceptions: [
      {
        file: 'src/feedback/build.ts',
        imports: ['src/canvas/mapGeometry.ts', 'src/whiteboard/geometry.ts', 'src/whiteboard/nearLine.ts'],
        reason:
          'Feedback places each mark with the geometry of the map and of the whiteboard, so it names what the user saw. mapGeometry.ts pulls in the router, so moving it down is its own change.',
      },
    ],
  },
  cli: {
    owns: 'The `anatomy` tool without file access: commands, output, and the corpus of broken boards for its tests. `bin/anatomy.ts` connects it to Node.',
    pure: true,
    folders: ['board', 'util'],
    packages: [],
  },
  workspace: {
    owns: 'Where work is kept: the one IndexedDB database, the project folder behind a small interface, the save queue, and the board watcher.',
    pure: true,
    folders: ['board', 'layer', 'util'],
    packages: ['zod'],
  },
  util: {
    owns: 'Small helpers that any module may use: `must` for a value that must be there, and the loose JSON type of the test builders.',
    pure: true,
    folders: [],
    packages: [],
  },
  examples: {
    owns: 'The example boards, as board files.',
    pure: true,
    folders: [],
    packages: [],
  },
  styles: {
    owns: 'Design tokens: colors, type scale, spacing, radii, and control sizes.',
    pure: true,
    folders: [],
    packages: [],
  },
  text: {
    owns: 'Safe renderer for the Markdown subset.',
    pure: false,
    folders: [],
    packages: ['react'],
  },
  status: {
    owns: 'Where an item the user made stands in the round trip to the agent, and the glyph and the key that show it.',
    pure: false,
    folders: ['app', 'board', 'icons', 'layer', 'util'],
    packages: ['@base-ui/react', 'clsx', 'react'],
  },
  app: {
    owns: 'App state (one pure reducer in a zustand store, with undo history), the screen state, the workspace provider, shell, top bar, empty states, dialogs.',
    pure: false,
    folders: [
      'board',
      'canvas',
      'cli',
      'commands',
      'examples',
      'feedback',
      'icons',
      'inspector',
      'layer',
      'layout',
      'notes',
      'overview',
      'scenarios',
      'status',
      'util',
      'whiteboard',
      'workspace',
    ],
    packages: ['@base-ui/react', 'clsx', 'react', 'sonner', 'virtual:anatomy-cli', 'zustand'],
    files: ['docs/authoring-guide.md', 'schema/board.v1.schema.json'],
  },
  commands: {
    owns: 'The one list of commands, their keys, the command menu, and the single key listener.',
    pure: false,
    folders: ['app', 'board', 'canvas', 'icons', 'inspector', 'notes', 'overview', 'whiteboard'],
    packages: ['cmdk', 'react'],
  },
  canvas: {
    owns: 'The React Flow map: cards, group areas, connections, user links, and the camera.',
    pure: false,
    folders: ['app', 'board', 'commands', 'icons', 'inspector', 'layer', 'layout', 'notes', 'scenarios', 'status', 'util', 'whiteboard'],
    packages: ['@xyflow/react', 'clsx', 'react', 'sonner', 'zustand'],
  },
  whiteboard: {
    owns: 'The tool bar, the draw surface, and the ink layer.',
    pure: false,
    folders: ['app', 'commands', 'layer', 'layout'],
    packages: ['@xyflow/react', 'perfect-freehand', 'react'],
  },
  icons: {
    owns: 'The icons: the Icon base, one component for each Phosphor icon the app draws, and their generated paths.',
    pure: false,
    folders: [],
    packages: ['clsx'],
  },
  inspector: {
    owns: "The sidebar: a view for every kind of selection, notes and the agent's answers, and the Review tab.",
    pure: false,
    folders: ['app', 'board', 'canvas', 'commands', 'feedback', 'icons', 'layer', 'notes', 'overview', 'scenarios', 'status', 'text', 'util'],
    packages: ['@base-ui/react', 'clsx', 'cmdk', 'react', 'zustand'],
  },
  overview: {
    owns: 'The Overview page.',
    pure: false,
    folders: ['app', 'board', 'canvas', 'commands', 'feedback', 'inspector', 'layer', 'scenarios', 'text'],
    packages: ['clsx', 'react'],
  },
  scenarios: {
    owns: 'The walkthrough bar: step state, highlights, and captions.',
    pure: false,
    folders: ['app', 'board', 'commands', 'icons', 'layer'],
    packages: ['clsx', 'react', 'zustand'],
  },
  notes: {
    owns: 'Note targets in words, and the undo toast.',
    pure: false,
    folders: ['app', 'board', 'layer', 'util'],
    packages: [],
  },
  test: {
    owns: 'Helpers for the unit tests. Only test code imports it.',
    pure: false,
    folders: [],
    packages: [],
  },
}

/** Files outside a test path that only test code imports. Their own imports are free, like a test's. */
const TEST_HELPERS = ['src/feedback/testLayers.ts', 'src/layer/testBoards.ts']

const root = process.cwd()
const src = join(root, 'src')

const isTest = (file: string) => /\.test\.tsx?$/.test(file) || file.startsWith('src/test/') || TEST_HELPERS.includes(file)

/** Every file of `src/` that can import, from the root of the repository. */
const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((name) => `src/${name.replaceAll('\\', '/')}`)
  .filter((file) => /\.(?:tsx?|css)$/.test(file))
  .sort()

const folderOf = (file: string): string => {
  const parts = file.split('/')
  return parts.length > 2 ? (parts[1] ?? '') : '.'
}

/** The name of the npm package a bare specifier names: `@scope/name` or `name`. */
const packageOf = (specifier: string) => (specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : (specifier.split('/')[0] ?? ''))

/** The file a relative specifier names, from the root of the repository, with its extension. */
function resolveFrom(file: string, specifier: string): string {
  const base = normalize(join(dirname(file), specifier.replace(/\?.*$/, ''))).replaceAll('\\', '/')
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(join(root, candidate)) && statSync(join(root, candidate)).isFile()) return candidate
  }
  return base
}

interface Found {
  file: string
  specifier: string
}

/** Every module specifier in a file. A dynamic import of something other than a string is returned with an empty specifier. */
function importsOf(file: string): Found[] {
  const text = readFileSync(join(root, file), 'utf8')
  if (file.endsWith('.css')) {
    return [...text.matchAll(/(?:composes:[^;]*?\bfrom|@import(?:\s+url\()?)\s*['"]([^'"]+)['"]/g)].map((m) => ({ file, specifier: m[1] ?? '' }))
  }
  const { module, errors } = parseSync(file, text, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' })
  if (errors.length > 0) throw new Error(`${file} does not parse: ${errors[0]?.message}`)
  const found: Found[] = [
    ...module.staticImports.map((i) => i.moduleRequest.value),
    ...module.staticExports.flatMap((e) => e.entries.flatMap((entry) => (entry.moduleRequest ? [entry.moduleRequest.value] : []))),
  ].map((specifier) => ({ file, specifier }))
  for (const dynamic of module.dynamicImports) {
    const argument = text.slice(dynamic.moduleRequest.start, dynamic.moduleRequest.end)
    const literal = /^(['"`])([^'"`$]*)\1$/.exec(argument)
    found.push({ file, specifier: literal ? (literal[2] ?? '') : '' })
  }
  // `import.meta.glob('../x/*.json')` imports files too.
  for (const meta of module.importMetas) {
    const glob = /^\.glob\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*")/.exec(text.slice(meta.end))
    if (glob) for (const m of (glob[1] ?? '').matchAll(/['"]([^'"]+)['"]/g)) found.push({ file, specifier: m[1] ?? '' })
  }
  return found
}

interface SyntaxNode {
  type: string
  start: number
  end: number
  callee?: SyntaxNode & { object?: SyntaxNode; property?: { name?: string } }
  arguments?: unknown[]
}

/**
 * The places where a failure of `import()` is handled in the chain on the `import()` itself. The build moves such a chain into
 * its preload step, and a stylesheet that fails there rejects past the handler, so the load is never tried again.
 */
function handledInChain(file: string, text: string): string[] {
  const found: string[] = []
  const startsWithImport = (node: SyntaxNode): boolean =>
    node.type === 'ImportExpression' || (node.callee?.object !== undefined && startsWithImport(node.callee.object))
  const walk = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return
    if (Array.isArray(value)) return value.forEach(walk)
    const node = value as SyntaxNode
    const method = node.callee?.property?.name
    const handles = method === 'catch' || (method === 'then' && node.arguments?.length === 2)
    if (handles && startsWithImport(node)) found.push(`${file}: ${text.slice(node.start, node.end)}`)
    Object.values(value).forEach(walk)
  }
  walk(parseSync(file, text, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' }).program)
  return found
}

const all = files.flatMap(importsOf)
const shipped = all.filter((i) => !isTest(i.file))

describe('the modules of src/', () => {
  it('have one row each in MODULES, and no row is left without its folder', () => {
    const folders = new Set(files.map(folderOf))
    // A folder that holds only board files or images is still a folder.
    for (const name of readdirSync(src)) if (statSync(join(src, name)).isDirectory()) folders.add(name)
    expect([...folders].sort(), 'add a row to MODULES in scripts/imports.test.ts for a new folder, or remove the row of a gone one').toEqual(
      Object.keys(MODULES).sort(),
    )
  })

  it('import only the folders, packages, and files their row lists', () => {
    const wrong: string[] = []
    for (const { file, specifier } of shipped) {
      const from = folderOf(file) as Folder
      const row = MODULES[from]
      if (specifier === '') {
        wrong.push(`${file} imports a computed path, which no table can check: import a fixed path`)
      } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(specifier)) {
        wrong.push(`${file} imports ${specifier}: the app never loads code from the network`)
      } else if (!specifier.startsWith('.')) {
        if (!row.packages.includes(packageOf(specifier)))
          wrong.push(`${file} imports the package ${packageOf(specifier)}, which the row of ${from} does not list`)
      } else {
        const target = resolveFrom(file, specifier)
        if (!target.startsWith('src/')) {
          if (!(row.files ?? []).includes(target)) wrong.push(`${file} imports ${target}, which the row of ${from} does not list`)
          continue
        }
        const to = folderOf(target) as Folder
        if (to === from || row.folders.includes(to)) continue
        const named = (row.exceptions ?? []).some((e) => e.file === file && e.imports.includes(target))
        if (!named) wrong.push(`${file} imports ${target}, but src/${from} may not import src/${to}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('list nothing that no file imports any more, so the table can only stay true', () => {
    const stale: string[] = []
    for (const [from, row] of Object.entries(MODULES) as [Folder, Module][]) {
      const mine = shipped.filter((i) => folderOf(i.file) === from && i.specifier !== '')
      const targets = new Set(mine.filter((i) => i.specifier.startsWith('.')).map((i) => resolveFrom(i.file, i.specifier)))
      const packages = new Set(mine.filter((i) => !i.specifier.startsWith('.')).map((i) => packageOf(i.specifier)))
      for (const folder of row.folders)
        if (![...targets].some((t) => t.startsWith('src/') && folderOf(t) === folder)) stale.push(`${from} lists the folder ${folder}`)
      for (const name of row.packages) if (!packages.has(name)) stale.push(`${from} lists the package ${name}`)
      for (const file of row.files ?? []) if (!targets.has(file)) stale.push(`${from} lists the file ${file}`)
      for (const e of row.exceptions ?? []) {
        for (const target of e.imports) {
          const used = mine.some((i) => i.file === e.file && i.specifier.startsWith('.') && resolveFrom(i.file, i.specifier) === target)
          if (!used) stale.push(`${from} has an exception for ${e.file} importing ${target}`)
          if (row.folders.includes(folderOf(target) as Folder)) stale.push(`${from} has an exception for ${target}, whose folder its row already lists`)
        }
      }
    }
    expect(stale, 'remove these from MODULES in scripts/imports.test.ts').toEqual([])
  })

  it('handle the failure of a script outside the chain on its import(), so a load that failed can be tried again', () => {
    expect(handledInChain('a.ts', "import('./a').then(ok, failed)")).toHaveLength(1)
    expect(handledInChain('a.ts', "import('./a').then((m) => m.a).catch(failed)")).toHaveLength(1)
    expect(handledInChain('a.ts', "load().then(ok, failed); import('./a').then((m) => m.a)")).toEqual([])
    const wrong = files.filter((file) => /\.tsx?$/.test(file) && !isTest(file)).flatMap((file) => handledInChain(file, readFileSync(join(root, file), 'utf8')))
    expect(wrong, 'put the import() in a function of its own, or await it in a try block').toEqual([])
  })

  it('keep the pure modules apart from React: a pure module lists only pure modules, and no React package', () => {
    const ui = ['react', 'react-dom', 'zustand', '@xyflow/react', '@base-ui/react', 'sonner', 'cmdk']
    const wrong: string[] = []
    for (const [from, row] of Object.entries(MODULES) as [Folder, Module][]) {
      if (!row.pure) continue
      for (const folder of row.folders) if (!MODULES[folder].pure) wrong.push(`${from} lists ${folder}, which is not pure`)
      for (const name of row.packages) if (ui.includes(name)) wrong.push(`${from} lists ${name}`)
    }
    expect(wrong).toEqual([])
  })

  it('form no cycle among the pure modules, so each one can be understood from the ones below it', () => {
    const pure = (Object.keys(MODULES) as Folder[]).filter((f) => MODULES[f].pure)
    const order: Folder[] = []
    const visiting = new Set<Folder>()
    const visit = (folder: Folder, path: Folder[]) => {
      if (order.includes(folder)) return
      expect(visiting.has(folder), `cycle: ${[...path, folder].join(' -> ')}`).toBe(false)
      visiting.add(folder)
      for (const next of MODULES[folder].folders) visit(next, [...path, folder])
      visiting.delete(folder)
      order.push(folder)
    }
    for (const folder of pure) visit(folder, [])
    expect(order.length).toBe(pure.length)
  })

  it('give every exception a reason, and keep the test helpers for test code only', () => {
    for (const row of Object.values(MODULES)) for (const e of row.exceptions ?? []) expect(e.reason.length, e.file).toBeGreaterThan(20)
    for (const helper of TEST_HELPERS) {
      expect(existsSync(join(root, helper)), `${helper} is gone: remove it from TEST_HELPERS`).toBe(true)
      const users = all.filter((i) => i.specifier.startsWith('.') && resolveFrom(i.file, i.specifier) === helper).map((i) => i.file)
      expect(users.length, `${helper} has no importer: remove it from TEST_HELPERS`).toBeGreaterThan(0)
      for (const user of users) expect(isTest(user), `${user} imports the test helper ${helper}`).toBe(true)
    }
  })
})
