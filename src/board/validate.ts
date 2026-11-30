import type { z } from 'zod'
import { BOARD_FORMAT, ITEM_KINDS, LIMITS, SCHEMA_VERSION, board as boardSchema, type Board } from './schema.ts'
import { keysOf, schemaAt } from './shape.ts'
import { freeId, nearest, slugify } from './suggest.ts'

/**
 * A short, stable name for each kind of problem, for scripts and for the `anatomy` command line tool.
 * The app shows `message`; the code never changes when a message is reworded.
 */
export type ProblemCode =
  // The file
  | 'file-too-large'
  | 'not-json'
  | 'not-object'
  | 'not-board'
  | 'schema-version'
  // One field
  | 'missing'
  | 'wrong-type'
  | 'empty'
  | 'too-long'
  | 'too-few'
  | 'too-many'
  | 'out-of-range'
  | 'bad-id'
  | 'bad-value'
  | 'unknown-key'
  | 'needs-reference'
  | 'invalid'
  // Between fields
  | 'duplicate-id'
  | 'unknown-group'
  | 'unknown-component'
  | 'unknown-target'
  | 'more-problems'
  // Warnings. The board opens, but something is likely wrong.
  | 'unknown-lesson'
  | 'changed-not-on-board'
  // Advice, from `advice.ts`. Only the command line tool reports these.
  | 'unconnected'
  | 'guarantee'
  | 'adopted-without-changes'
  | 'unanswered-feedback'
  | 'unknown-feedback-item'
  | 'withdrawn-answered'
  | 'responds-to-other'
  | 'revision-not-raised'
  | 'revision-not-risen'
  | 'no-explanation'
  | 'feedback-unreadable'
  | 'no-assumptions'

export interface BoardProblem {
  /** Where the problem is, for example `relationships[2].to`. Empty for the whole file. */
  path: string
  message: string
  /** Set on every problem `parseBoard` reports. Problems from other readers, such as the layer, have none. */
  code?: ProblemCode
  /** A concrete fix when one can be computed, for example `Did you mean "payment"?`. */
  hint?: string
}

export type ParseResult =
  | { ok: true; board: Board; warnings: BoardProblem[] }
  | {
      ok: false
      /** At most 25 problems. When there are more, the last entry says how many are left out. */
      errors: BoardProblem[]
      /** How many problems the list leaves out. */
      omitted?: number
      /** One line that says which reference checks did not run, when a list could not be read well enough for them. */
      skipped?: string
    }

const MAX_REPORTED_ERRORS = 25

/**
 * Parses and validates the text of a board file.
 *
 * Never throws for bad input. A failed result lists every problem found,
 * so the caller can keep the current board and show the list.
 */
export interface ParseOptions {
  /** Lesson IDs this app can show. A board that names another lesson still opens, with a warning. */
  knownLessons?: readonly string[]
}

export function parseBoard(fileText: string, options: ParseOptions = {}): ParseResult {
  // Some editors start a file with a byte order mark. JSON.parse rejects it.
  if (fileText.startsWith('\uFEFF')) fileText = fileText.slice(1)

  const bytes = new TextEncoder().encode(fileText).length
  if (bytes > LIMITS.fileBytes) {
    return fail('', 'file-too-large', boardTooLargeMessage(bytes))
  }

  let data: unknown
  try {
    data = JSON.parse(fileText)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return fail('', 'not-json', `The file is not valid JSON: ${detail}`)
  }
  return checkBoard(data, options)
}

/** The checks of `parseBoard` after the JSON is read: the header, the fields, then the references. */
export function checkBoard(data: unknown, options: ParseOptions = {}): ParseResult {
  const headerProblem = checkHeader(data)
  if (headerProblem) return { ok: false, errors: [headerProblem] }

  const parsed = boardSchema.safeParse(data)
  if (!parsed.success) {
    // Hints are computed only for the problems that are reported, so a file with thousands of problems stays fast.
    const ids = once(() => idsIn(data))
    const issues = parsed.error.issues
    const shape = issues.slice(0, MAX_REPORTED_ERRORS).map((issue) => fromIssue(issue, data, ids))
    // The parts of the board that do read still get their cross-checks, so one pass lists both kinds of problem.
    const { parts, unread } = readableParts(data)
    const skipped = new Set<PartName>()
    const references = checkReferences(parts, { taken: ids(), hints: MAX_REPORTED_ERRORS - shape.length, unread, skipped })
    const total = issues.length + references.length
    const result = limit([...shape, ...references].slice(0, MAX_REPORTED_ERRORS), total)
    if (skipped.size === 0 || result.ok) return result
    return {
      ...result,
      skipped: `Some reference checks were skipped, because the IDs in ${[...skipped].join(', ')} could not be read. Fix the errors and check again.`,
    }
  }

  const errors = checkReferences(parsed.data)
  if (errors.length > 0) return limit(errors.slice(0, MAX_REPORTED_ERRORS), errors.length)

  return { ok: true, board: parsed.data, warnings: collectWarnings(parsed.data, options) }
}

/** Gives a clear message for files that are not boards, or boards from another version. */
function checkHeader(data: unknown): BoardProblem | undefined {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { path: '', code: 'not-object', message: 'A board file must contain one JSON object.' }
  }
  const record = data as Record<string, unknown>
  if (record.format !== BOARD_FORMAT) {
    return {
      path: 'format',
      code: 'not-board',
      message: `This is not an Anatomy board. Expected "format": "${BOARD_FORMAT}".`,
    }
  }
  if (record.schemaVersion !== SCHEMA_VERSION) {
    return {
      path: 'schemaVersion',
      code: 'schema-version',
      message: `This board uses schema version ${JSON.stringify(record.schemaVersion)}. This app supports version ${SCHEMA_VERSION}.`,
    }
  }
  return undefined
}

/**
 * What the checks between fields read from a board that failed the schema: only the values that are valid on their
 * own, each at its place in the file. A value that is missing or wrong is left out, and so is every check that needs it,
 * so a bad part is never reported as a missing one.
 */
interface ReferenceParts {
  id?: string | undefined
  groups?: { id?: string | undefined }[]
  components?: { id?: string | undefined; group?: string | undefined }[]
  relationships?: { id?: string | undefined; from?: string | undefined; to?: string | undefined }[]
  items?: { id?: string | undefined; kind?: string | undefined; about?: string | undefined }[]
  scenarios?: { id?: string | undefined; steps: { highlight: (string | undefined)[] }[] }[]
}
/** The lists whose IDs the other lists refer to. */
type PartName = 'groups' | 'components' | 'relationships'
const TARGET_LISTS: readonly PartName[] = ['components', 'relationships']

const validId = boardSchema.shape.id

/** Reads the values of a board that failed the schema, one by one. Needs `data` to be an object, which `checkHeader` ensures. */
function readableParts(data: unknown): { parts: ReferenceParts; unread: PartName[] } {
  const unread = new Set<PartName>()
  // The keys read here are not keys of any prototype, so a plain lookup finds only what the file has.
  const own = (owner: unknown, key: string): unknown => (owner as Record<string, unknown> | null | undefined)?.[key]
  const valid = (value: unknown): string | undefined => (validId.safeParse(value).success ? (value as string) : undefined)
  const read = (owner: unknown, key: string) => valid(own(owner, key))
  const list = <T extends { id?: string | undefined }>(name: PartName | 'items' | 'scenarios', each: (entry: unknown) => T): T[] => {
    const value = own(data, name)
    // A list that is left out of the file is empty, except the components, which every board needs.
    if (value === undefined && name !== 'components') return []
    const sets = name !== 'items' && name !== 'scenarios'
    if (!Array.isArray(value)) {
      if (sets) unread.add(name)
      return []
    }
    return value.map((entry) => {
      const made = each(entry)
      if (sets && made.id === undefined) unread.add(name)
      return made
    })
  }
  const array = (owner: unknown, key: string): unknown[] => {
    const value = own(owner, key)
    return Array.isArray(value) ? value : []
  }
  const parts: ReferenceParts = {
    id: read(data, 'id'),
    groups: list('groups', (g) => ({ id: read(g, 'id') })),
    components: list('components', (c) => ({ id: read(c, 'id'), group: read(c, 'group') })),
    relationships: list('relationships', (r) => ({ id: read(r, 'id'), from: read(r, 'from'), to: read(r, 'to') })),
    items: list('items', (it) => {
      const kind = own(it, 'kind') as string
      return { id: read(it, 'id'), kind: ITEM_KINDS.includes(kind as never) ? kind : undefined, about: read(it, 'about') }
    }),
    scenarios: list('scenarios', (s) => {
      return { id: read(s, 'id'), steps: array(s, 'steps').map((step) => ({ highlight: array(step, 'highlight').map(valid) })) }
    }),
  }
  return { parts, unread: [...unread] }
}

interface ReferenceOptions {
  /** IDs the lists do not show, so a suggested new ID is free in the whole file. */
  taken?: ReadonlySet<string> | undefined
  /** How many problems may still get a hint, because the list is cut at the limit. */
  hints?: number
  /** The lists that have a value that did not read. A check that needs one of their IDs does not run. */
  unread?: readonly PartName[]
  /** Gets the lists whose IDs a check needed and did not have. */
  skipped?: Set<PartName>
}

function checkReferences(
  board: ReferenceParts,
  { taken = new Set(), hints = MAX_REPORTED_ERRORS, unread = [], skipped }: ReferenceOptions = {},
): BoardProblem[] {
  const errors: BoardProblem[] = []

  // A part that has no valid ID is named by its kind alone.
  const named = (kind: string, id: string | undefined) => (id === undefined ? `this ${kind}` : `${kind} "${id}"`)
  const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

  // IDs are unique across the whole document, so a reference like `about`
  // or a scenario highlight always points at exactly one thing.
  const owners = new Map<string, string>()
  const lists = [board.groups, board.components, board.relationships, board.items, board.scenarios]
  const allIds = new Set([
    ...taken,
    ...(board.id === undefined ? [] : [board.id]),
    ...lists.flatMap((list) => (list ?? []).flatMap((x) => (x.id === undefined ? [] : [x.id]))),
  ])
  const claim = (id: string | undefined, path: string) => {
    if (id === undefined) return
    const first = owners.get(id)
    if (first === undefined) owners.set(id, path)
    else
      errors.push({
        path,
        code: 'duplicate-id',
        message: `The ID "${id}" is already used at ${first}. IDs must be unique.`,
        hint: `Use a new ID, for example "${freeId(id, allIds, LIMITS.id)}".`,
      })
  }
  claim(board.id, 'id')
  board.groups?.forEach((g, i) => claim(g.id, `groups[${i}].id`))
  board.components?.forEach((c, i) => claim(c.id, `components[${i}].id`))
  board.relationships?.forEach((r, i) => claim(r.id, `relationships[${i}].id`))
  board.items?.forEach((it, i) => claim(it.id, `items[${i}].id`))
  board.scenarios?.forEach((s, i) => claim(s.id, `scenarios[${i}].id`))

  // The IDs of a list are known only when every entry of it has one.
  const idsOf = (name: PartName) => (unread.includes(name) ? undefined : new Set((board[name] ?? []).flatMap((x) => (x.id === undefined ? [] : [x.id]))))
  const groups = idsOf('groups')
  const components = idsOf('components')
  const relationships = idsOf('relationships')
  // A target is a component or a relationship, so it is known only when both lists read.
  const targets = components && relationships && new Set([...components, ...relationships])
  // The IDs a value is looked up in, when it names nothing. When those IDs did not read, it is not checked, and the lists are noted.
  const dangling = (value: string | undefined, ids: ReadonlySet<string> | undefined, lists: readonly PartName[]) => {
    if (value !== undefined && ids === undefined) for (const name of lists) if (unread.includes(name)) skipped?.add(name)
    return value !== undefined && ids?.has(value) === false ? ids : undefined
  }
  // Only problems that will be reported get a hint.
  const didYouMean = (value: string, candidates: ReadonlySet<string>) => (errors.length < hints ? hintFor(value, candidates) : {})

  board.components?.forEach((c, i) => {
    const near = dangling(c.group, groups, ['groups'])
    if (near && c.group !== undefined) {
      errors.push({
        path: `components[${i}].group`,
        code: 'unknown-group',
        ...didYouMean(c.group, near),
        message: `${sentence(named('component', c.id))} is in group "${c.group}", which is not a group on this board.`,
      })
    }
  })

  board.relationships?.forEach((r, i) => {
    for (const end of ['from', 'to'] as const) {
      const value = r[end]
      const near = dangling(value, components, ['components'])
      if (near && value !== undefined) {
        errors.push({
          path: `relationships[${i}].${end}`,
          code: 'unknown-component',
          ...didYouMean(value, near),
          message: `${sentence(named('relationship', r.id))} points ${end} "${value}", which is not a component on this board.`,
        })
      }
    }
  })

  board.items?.forEach((it, i) => {
    const near = dangling(it.about, targets, TARGET_LISTS)
    if (near && it.about !== undefined) {
      errors.push({
        path: `items[${i}].about`,
        code: 'unknown-target',
        ...didYouMean(it.about, near),
        message: `${it.id === undefined ? 'This ' : 'The '}${it.kind ?? 'item'}${it.id === undefined ? '' : ` "${it.id}"`} is about "${it.about}", which is not a component or relationship on this board.`,
      })
    }
  })

  board.scenarios?.forEach((s, si) => {
    s.steps.forEach((step, ti) => {
      step.highlight.forEach((target, hi) => {
        const near = dangling(target, targets, TARGET_LISTS)
        if (near && target !== undefined) {
          errors.push({
            path: `scenarios[${si}].steps[${ti}].highlight[${hi}]`,
            code: 'unknown-target',
            ...didYouMean(target, near),
            message: `Step ${ti + 1} of ${named('scenario', s.id)} highlights "${target}", which is not a component or relationship on this board.`,
          })
        }
      })
    })
  })

  return errors
}

function collectWarnings(board: Board, options: ParseOptions): BoardProblem[] {
  const warnings: BoardProblem[] = []
  if (options.knownLessons) {
    const known = new Set(options.knownLessons)
    board.components.forEach((c, i) => {
      if (c.lesson !== undefined && !known.has(c.lesson)) {
        warnings.push({
          path: `components[${i}].lesson`,
          code: 'unknown-lesson',
          message: `Component "${c.id}" names the lesson "${c.lesson}", which this version of Anatomy does not have.`,
        })
      }
    })
  }
  const targets = new Set([...board.components.map((c) => c.id), ...board.relationships.map((r) => r.id)])
  board.responses?.items.forEach((r, i) => {
    r.changed.forEach((changedId, j) => {
      if (!targets.has(changedId)) {
        warnings.push({
          path: `responses.items[${i}].changed[${j}]`,
          code: 'changed-not-on-board',
          ...(warnings.length < MAX_REPORTED_ERRORS ? hintFor(changedId, targets) : {}),
          message: `The answer to "${r.feedbackId}" says it changed "${changedId}", which is not a component or relationship on this board.`,
        })
      }
    })
  })
  return warnings
}

/** A hint that names the nearest existing ID, when the value looks like a typo of one. */
function hintFor(value: string, candidates: ReadonlySet<string>): { hint?: string } {
  const near = nearest(value, candidates)
  return near === undefined ? {} : { hint: `Did you mean "${near}"?` }
}

function valueAt(data: unknown, path: readonly PropertyKey[]): unknown {
  let current = data
  for (const key of path) {
    if (current === null || typeof current !== 'object') return undefined
    const record = current as Record<PropertyKey, unknown>
    current = Object.hasOwn(record, key) ? record[key] : undefined
  }
  return current
}

/** The IDs a board file declares, read from the raw JSON, for hints given before the schema passes. */
function idsIn(data: unknown): Set<string> {
  const ids = new Set<string>()
  if (data === null || typeof data !== 'object') return ids
  const record = data as Record<string, unknown>
  if (typeof record.id === 'string') ids.add(record.id)
  for (const list of ['groups', 'components', 'relationships', 'items', 'scenarios']) {
    const entries = Object.hasOwn(record, list) ? record[list] : undefined
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      const id = entry !== null && typeof entry === 'object' ? (entry as Record<string, unknown>).id : undefined
      if (typeof id === 'string') ids.add(id)
    }
  }
  return ids
}

/** Computes a value on first use and keeps it. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | undefined
  return () => (made ??= { value: make() }).value
}

function fromIssue(issue: z.core.$ZodIssue, data: unknown, ids: () => Set<string>): BoardProblem {
  const problem = { path: formatPath(issue.path), message: issue.message }
  const value = valueAt(data, issue.path)
  const withHint = (code: ProblemCode, hint?: string): BoardProblem => (hint === undefined ? { ...problem, code } : { ...problem, code, hint })
  switch (issue.code) {
    case 'invalid_type':
      return value === undefined ? withHint('missing', 'The field is missing.') : withHint('wrong-type')
    case 'too_big':
      if (issue.origin === 'string' && typeof value === 'string') return withHint('too-long', `It has ${value.trim().length}.`)
      if (issue.origin === 'array' && Array.isArray(value)) return withHint('too-many', `It has ${value.length}.`)
      return withHint('out-of-range')
    case 'too_small':
      if (issue.origin === 'string') return withHint('empty')
      if (issue.origin === 'array') return withHint('too-few')
      return withHint('out-of-range')
    case 'invalid_format': {
      const slug = typeof value === 'string' ? slugify(value, LIMITS.id) : ''
      if (slug === '') return withHint('bad-id')
      const taken = ids()
      return withHint('bad-id', `Try "${taken.has(slug) ? freeId(slug, taken, LIMITS.id) : slug}".`)
    }
    case 'invalid_value': {
      const near = typeof value === 'string' ? nearest(value, issue.values.map(String)) : undefined
      return withHint('bad-value', near === undefined ? undefined : `Did you mean "${near}"?`)
    }
    case 'unrecognized_keys': {
      const allowed = keysOf(schemaAt(issue.path))
      const fixes = issue.keys.flatMap((key) => {
        const near = nearest(key, allowed)
        return near === undefined ? [] : [{ key, near }]
      })
      const [only] = fixes
      if (fixes.length === 1 && only && issue.keys.length === 1) return withHint('unknown-key', `Did you mean "${only.near}"?`)
      return withHint('unknown-key', fixes.length === 0 ? undefined : `Did you mean ${fixes.map((f) => `"${f.near}" for "${f.key}"`).join(', ')}?`)
    }
    case 'custom':
      return withHint(issue.path.at(-1) === 'references' ? 'needs-reference' : 'invalid')
    default:
      return withHint('invalid')
  }
}

export function formatPath(path: readonly PropertyKey[]): string {
  return path.map((key, i) => (typeof key === 'number' ? `[${key}]` : i === 0 ? String(key) : `.${String(key)}`)).join('')
}

function fail(path: string, code: ProblemCode, message: string): ParseResult {
  return { ok: false, errors: [{ path, code, message }] }
}

/** The first problems of `total`, with a last entry that counts the rest. */
function limit(shown: BoardProblem[], total: number): ParseResult {
  const omitted = total - shown.length
  if (omitted <= 0) return { ok: false, errors: shown }
  return { ok: false, errors: [...shown, { path: '', code: 'more-problems', message: `${omitted} more problems are not shown.` }], omitted }
}

/** What the app says about a board file over the size limit. Needs only the size, so a caller can say it before reading the file. */
export function boardTooLargeMessage(bytes: number): string {
  return `The file is ${formatBytes(bytes)}. The limit is ${formatBytes(LIMITS.fileBytes)}.`
}

function formatBytes(bytes: number): string {
  return `${bytes.toLocaleString('en-US')} bytes`
}
