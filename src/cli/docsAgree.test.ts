import { lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { agentReadme, SEND_PROMPT } from '../app/agentReadme'
import { readFeedback } from '../board/advice'
import { boardJsonSchema } from '../board/jsonSchema'
import { LIMITS } from '../board/schema'
import { parseBoard } from '../board/validate'
import type { FeedbackItem } from '../feedback/types'
import { usage } from './anatomy'
import { applyPatch, OP_CODES, OP_KEYS, PATCH_LIMITS } from './apply'
import { MAX_SHOW_IDS } from './readCommands'

// Every place that tells an agent how to change a board must say the same thing, and name only what the tool has.
// These are text checks over the files, with no framework.
// A guide, a README, and a prompt can all drift from the tool, so this test reads each one against `anatomy help`.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const help = usage('node .anatomy/anatomy.mjs')
const commands = [...help.matchAll(/^ {2}([a-z]+)\b/gm)].map((m) => m[1]!)
const flags = [...new Set([...help.matchAll(/^ {2}(--[a-z-]+)/gm)].map((m) => m[1]!))]

/** The texts that tell an agent how to work on a board. The README core and the prompts are built in code. */
const docs: Record<string, string> = {
  'README.md': read('README.md'),
  'CLAUDE.md': read('CLAUDE.md'),
  'docs/authoring-guide.md': read('docs/authoring-guide.md'),
  'docs/board-format.md': read('docs/board-format.md'),
  'skills/anatomy/SKILL.md': read('skills/anatomy/SKILL.md'),
  'the .anatomy/README.md that the app writes': agentReadme(),
  'the Send prompt': SEND_PROMPT,
  'anatomy help': help,
  'src/examples/anatomy.board.json': read('src/examples/anatomy.board.json'),
}

/** The inline code of a text, one string per span. */
const spans = (text: string) => [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!)

/** The fenced code blocks of a text, one string per block, read for commands only. */
const blocks = (text: string) => [...text.matchAll(/^```[^\n]*\n([\s\S]*?)\n```/gm)].map((m) => m[1]!)

/** The paragraphs and table rows that talk about the tool, so a flag of something else, such as a CSS variable, is not read as a flag of the tool. */
const aboutTool = (text: string) =>
  text
    .split(/\n\s*\n/)
    .flatMap((p) => (p.startsWith('|') ? p.split('\n') : [p]))
    .filter((p) => /anatomy\.mjs|npm run anatomy|`(?:validate|fmt|apply|feedback|outline|show|topic|schema)[ `]/.test(p))

describe('the commands and flags in the docs and prompts', () => {
  it('lists the commands that this test reads from anatomy help', () => {
    expect(commands).toEqual(expect.arrayContaining(['validate', 'fmt', 'apply', 'feedback', 'outline', 'show', 'id', 'topic', 'schema', 'help']))
    expect(flags).toEqual(expect.arrayContaining(['--bump', '--fix', '--strict', '--base', '--cascade', '--dry-run', '--json', '--board']))
  })

  it.each(Object.entries(docs))('%s names only commands that the tool has', (_name, text) => {
    const named = spans(text).flatMap((span) => [...span.matchAll(/(?:anatomy\.mjs|npm run anatomy --|^anatomy) ([a-z]+)\b/g)].map((m) => m[1]!))
    // A fenced block names a command only after `anatomy.mjs`, so prose such as "anatomy.mjs is" is not read.
    const inBlocks = blocks(text).flatMap((block) => [...block.matchAll(/anatomy\.mjs ([a-z]+)\b/g)].map((m) => m[1]!))
    expect(named.filter((c) => !commands.includes(c))).toEqual([])
    expect(inBlocks.filter((c) => !commands.includes(c))).toEqual([])
  })

  it.each(Object.entries(docs))('%s names only flags that the tool has', (_name, text) => {
    const named = aboutTool(text).flatMap((p) => spans(p).flatMap((span) => [...span.matchAll(/(?<![\w-])--[a-z][a-z-]*/g)].map((m) => m[0])))
    expect(named.filter((f) => !flags.includes(f))).toEqual([])
  })

  it('has the README core command table list every command', () => {
    // The table holds the only bare command spans, such as `outline` and `show <id...>`.
    const table = agentReadme().split('## Commands')[1]!.split('## Topics')[0]!
    const rows = [...table.matchAll(/^\| `([a-z]+)/gm)].map((m) => m[1]!)
    expect(rows.filter((c) => !commands.includes(c))).toEqual([])
    expect(commands.filter((c) => !rows.includes(c))).toEqual([])
  })
})

describe('changing a board', () => {
  // The first board is written as a file, because `apply` needs a board to change. Every later change is a patch.
  const rewrite = [
    /\b(?:re)?writ(?:e|ing) the (?:whole|entire|full) (?:file|board)\b/i,
    /\bfull rewrite\b/i,
    /\brewrite of the whole file\b/i,
    /\brewrite the (?:file|board)\b/i,
    /\bafter you rewrite\b/i,
    /\bwhole board as one file\b/i,
    /\bbig restructure\b/i,
  ]

  it.each(Object.entries(docs))('%s does not recommend writing the whole file again', (_name, text) => {
    expect(rewrite.filter((pattern) => pattern.test(text)).map(String)).toEqual([])
  })

  it('has the Send prompt name feedback, apply, and validate, and not a rewrite', () => {
    expect(SEND_PROMPT).toContain('anatomy.mjs apply')
    expect(SEND_PROMPT).toContain('anatomy.mjs validate')
    expect(SEND_PROMPT).toContain('anatomy.mjs feedback')
    expect(SEND_PROMPT).not.toMatch(/next revision/i)
  })

  it('has the same Send prompt in the README, the agent instructions, and the guide', () => {
    for (const path of ['README.md', 'CLAUDE.md', 'docs/authoring-guide.md']) expect(docs[path], path).toContain(SEND_PROMPT)
  })

  it.each(['the .anatomy/README.md that the app writes', 'CLAUDE.md', 'docs/authoring-guide.md', 'docs/board-format.md', 'skills/anatomy/SKILL.md'])(
    '%s tells the agent to use apply, validate, and fmt --fix',
    (name) => {
      const text = docs[name]!
      // The README core names the commands in a table, as `apply [patch]`, and the others as `node .anatomy/anatomy.mjs apply`.
      for (const command of ['apply', 'validate']) expect(text, `${name} ${command}`).toMatch(new RegExp(`anatomy\\.mjs ${command}\\b|\`${command}[ \`]`))
      expect(text, name).toMatch(/fmt --fix/)
    },
  )

  it('has an AGENTS.md that is a link to CLAUDE.md', () => {
    expect(lstatSync(join(root, 'AGENTS.md')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(root, 'AGENTS.md'))).toBe('CLAUDE.md')
  })
})

describe('the setup section of the agent instructions', () => {
  const claude = docs['CLAUDE.md']!
  const section = (heading: string) => claude.split(new RegExp(`^## ${heading}\\n`, 'm'))[1]!.split(/^## /m)[0]!
  const setup = section('Set up Anatomy for the user')
  const own = section('Changing Anatomy itself')

  it('has the user run anatomy in the project folder', () => {
    expect(setup).toMatch(/run `anatomy` in the project folder/)
  })

  it('has the agent check for the command, and install it as docs/command.md says', () => {
    expect(setup).toContain('run `anatomy --version`')
    expect(setup).toContain('section "Install" of `docs/command.md`')
    expect(setup).not.toContain('section "Install" of `README.md`')
  })

  it('says that its paths are relative to the Anatomy repository, and never says "this repository"', () => {
    expect(claude).toContain('Paths in this file are relative to the Anatomy repository, https://github.com/snitilf/Anatomy.')
    expect(claude).not.toMatch(/this repository/i)
  })

  it('has README.md send the reader to the command, and to Open folder only without it', () => {
    const readme = docs['README.md']!
    const quick = readme.split(/^## Quick start\n/m)[1]!.split(/^## /m)[0]!
    expect(quick).toMatch(/^1\. Build and install the `anatomy` command:/m)
    expect(quick).toContain('npm install -g ./release/anatomy.tgz')
    expect(quick).toMatch(/^2\. Open a terminal in your project folder and run the command:\n\n {3}```sh\n {3}anatomy\n/m)
    // Open folder is the way without the command, so every line that names it says so.
    const openFolder = readme.split('\n').filter((line) => line.includes('**Open folder**'))
    expect(openFolder.length).toBeGreaterThan(0)
    for (const line of openFolder) expect(line).toMatch(/^Without the command, /)
    expect(quick.indexOf('**Open folder**')).toBeGreaterThan(quick.indexOf('npm install -g ./release/anatomy.tgz'))
  })

  it('does not send the user to the dev server, to a clone, or to port 5173', () => {
    expect(setup).not.toMatch(/5173|npm run dev|npm install(?! -g)|[Cc]lone this repository/)
  })

  it('names the board tool as node .anatomy/anatomy.mjs', () => {
    expect(setup).toContain('`node .anatomy/anatomy.mjs`')
  })

  it('keeps the steps for the dev server under the work on Anatomy itself', () => {
    expect(own).toContain('npm run dev')
    expect(own).toContain('http://127.0.0.1:5173')
    expect(own).toContain('Users of Anatomy need it only when they cannot install the command.')
  })

  it('names no word of the command that this test reads as a board tool command', () => {
    // `anatomy stop` in a span would be read as `stop` of the board tool, so the text says "the word stop" or leaves it out.
    expect(spans(claude).filter((span) => /^anatomy [a-z]/.test(span))).toEqual([])
  })
})

describe('the .gitignore lines of the user documents', () => {
  // The README core that the app writes is left out on purpose: `layer.backup.json` is no longer written, and no new project has one.
  it.each(['README.md', 'CLAUDE.md', 'skills/anatomy/SKILL.md'])('%s also names the old layer backup, and says that kept/ ignores itself', (name) => {
    const paragraph = docs[name]!.split(/\n\s*\n/).find((p) => p.includes('.gitignore'))!
    expect(paragraph, name).toContain('.anatomy/layer.backup.json')
    expect(docs[name], name).toContain('The folder `.anatomy/kept/` ignores itself')
  })
})

describe('the .gitignore lines', () => {
  const ignored = ['layer.json', 'feedback.json', 'anatomy.mjs', 'patch.json', 'board.prev.json']

  it.each(['README.md', 'CLAUDE.md', 'the .anatomy/README.md that the app writes', 'skills/anatomy/SKILL.md'])(
    '%s lists every file of .anatomy that stays out of git',
    (name) => {
      const paragraph = docs[name]!.split(/\n\s*\n/).find((p) => p.includes('.gitignore'))
      expect(paragraph, name).toBeDefined()
      expect(ignored.filter((file) => !paragraph!.includes(file))).toEqual([])
    },
  )
})

// docs/board-format.md and the authoring guide repeat the schema for the people and agents who read them. These checks keep each
// repeated name, flag, kind and number equal to the schema and the tool, so a change to either side shows here.

type Node = z.core.JSONSchema.JSONSchema
type Bound = 'minItems' | 'maxItems' | 'minLength' | 'maxLength' | 'minimum' | 'maximum'

const jsonSchema: Node = boardJsonSchema()
const format = docs['docs/board-format.md']!
const guideText = docs['docs/authoring-guide.md']!

/** The node of the board schema at a path such as `components[].source.references`, where `[]` steps into the items of a list. */
function at(path: string): Node {
  let node = jsonSchema
  for (const segment of path.split('.')) {
    const next = node.properties?.[segment.replace(/\[\]$/, '')]
    if (next === undefined || typeof next === 'boolean') throw new Error(`The board schema has no ${path}`)
    const items = next.items
    if (!segment.endsWith('[]')) node = next
    else if (items !== undefined && typeof items !== 'boolean' && !Array.isArray(items)) node = items
    else throw new Error(`The board schema has no list at ${path}`)
  }
  return node
}

/** The one value of a bound at every path, such as the `maxLength` of every label. Paths that disagree fail. */
function one(paths: string[], bound: Bound): number {
  const values = [...new Set(paths.map((path) => at(path)[bound]))]
  const [value] = values
  if (values.length !== 1 || value === undefined) throw new Error(`${bound} differs across ${paths.join(', ')}: ${values.join(', ')}`)
  return value
}

/** The values of an enum, as strings. */
const kinds = (path: string) => (at(path).enum ?? []).map(String)

/** The text of a section, from its heading to the next heading of the same level or higher. */
function section(text: string, heading: string): string {
  const level = heading.match(/^#+/)![0].length
  const start = text.indexOf(`\n${heading}\n`)
  if (start === -1) throw new Error(`No section ${heading}`)
  const rest = text.slice(start + heading.length + 2)
  const end = rest.search(new RegExp(`^#{1,${level}} `, 'm'))
  return end === -1 ? rest : rest.slice(0, end)
}

/** The rows of the first table in a text whose header starts with a cell, each row as its cells. A `\|` stays in its cell. */
function table(text: string, header: string): string[][] {
  const lines = text.split('\n')
  const first = lines.findIndex((line) => line.startsWith(`| ${header} |`))
  if (first === -1) throw new Error(`No table with the header ${header}`)
  const rows: string[][] = []
  for (const line of lines.slice(first + 2)) {
    if (!line.startsWith('|')) break
    rows.push(
      line
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim()),
    )
  }
  return rows
}

const fields = (node: Node) => Object.keys(node.properties ?? {})
const grouped = (n: number) => n.toLocaleString('en-US')

describe('the fields of board-format.md', () => {
  it('lists every top-level field in the schema order, each with its required flag', () => {
    const rows = table(section(format, '## Top level'), 'Field').map(([field, required]) => [field, required])
    expect(rows).toEqual(fields(jsonSchema).map((name) => [`\`${name}\``, (jsonSchema.required ?? []).includes(name) ? 'yes' : 'no']))
  })

  it('lists every field of the responses block and of one answer', () => {
    const rows = table(section(format, '## Responses'), 'Field').map(([field]) => field)
    const names = [...fields(at('responses')).filter((name) => name !== 'items'), ...fields(at('responses.items[]'))]
    expect(rows).toEqual(names.map((name) => `\`${name}\``))
  })

  // The sections in prose name each field of their object, so a new field of the schema needs a word in the document.
  it.each([
    ['## Groups', ['groups[]']],
    ['## Components', ['components[]', 'components[].position']],
    ['## Relationships', ['relationships[]']],
    ['## Sources', ['components[].source', 'components[].source.references[]']],
    ['## Items', ['items[]']],
    ['## Scenarios', ['scenarios[]', 'scenarios[].steps[]']],
  ])('names every field in the section %s', (heading, objects) => {
    const named = spans(section(format, heading))
    const sources = heading === '## Relationships' ? ['source'] : []
    const missing = objects.flatMap((path) => fields(at(path))).filter((name) => !named.includes(name) && !sources.includes(name))
    expect(missing, `${heading} of docs/board-format.md`).toEqual([])
  })

  it('lists the kinds of a relationship and of a source in the schema order, and the kinds of an item and of an answer', () => {
    expect(table(section(format, '## Relationships'), 'Kind').map(([kind]) => kind)).toEqual(kinds('relationships[].kind').map((k) => `\`${k}\``))
    expect(table(section(format, '## Sources'), 'Kind').map(([kind]) => kind)).toEqual(kinds('components[].source.kind').map((k) => `\`${k}\``))
    const itemKinds = section(format, '## Items')
      .split('\n')
      .find((line) => line.startsWith('The `kind` is'))!
    expect(spans(itemKinds).slice(1)).toEqual(kinds('items[].kind'))
    const status = table(section(format, '## Responses'), 'Field').find(([field]) => field === '`status`')![1]!
    expect(spans(status).filter((span) => span !== 'text')).toEqual(kinds('responses.items[].status'))
  })

  it('gives every limit in the Limits table, as the schema sets it', () => {
    const max = (paths: string[]) => one(paths, 'maxItems')
    const length = (paths: string[]) => `${one(paths, 'maxLength')} characters`
    const expected: Record<string, string> = {
      'File size': `${grouped(LIMITS.fileBytes)} bytes`,
      Components: `${one(['components'], 'minItems')} to ${max(['components'])}`,
      Relationships: `${max(['relationships'])}`,
      Groups: `${max(['groups'])}`,
      Items: `${max(['items'])}`,
      Scenarios: `${max(['scenarios'])}`,
      'Response items': `${max(['responses.items'])}`,
      'Steps in a scenario': `${one(['scenarios[].steps'], 'minItems')} to ${max(['scenarios[].steps'])}`,
      'Highlights in a step': `${max(['scenarios[].steps[].highlight'])}`,
      'References in a source': `${max(['components[].source.references', 'relationships[].source.references'])}`,
      'Entries in `inputs`, `outputs`, `includes`, `excludes`': `${max(['components[].inputs', 'components[].outputs', 'scope.includes', 'scope.excludes'])}`,
      ID: length(['id', 'groups[].id', 'components[].id', 'components[].group', 'relationships[].from', 'items[].about', 'scenarios[].steps[].highlight[]']),
      '`title` (board or scenario)': length(['title', 'scenarios[].title']),
      '`label`': length(['groups[].label', 'components[].label', 'relationships[].label', 'components[].source.references[].label']),
      '`summary`, `description`, reference `note`, list entries': length([
        'components[].summary',
        'scenarios[].summary',
        'groups[].description',
        'components[].source.references[].note',
        'components[].inputs[]',
        'scope.includes[]',
      ]),
      '`goal`, item `text`, step `caption`, reference `path`': length([
        'goal',
        'items[].text',
        'scenarios[].steps[].caption',
        'components[].source.references[].path',
      ]),
      '`explanation`': length(['components[].explanation', 'relationships[].explanation']),
      '`revision`': `a whole number from ${one(['revision'], 'minimum')} to ${one(['revision'], 'maximum')}`,
      Coordinates: `${one(['components[].position.x', 'components[].position.y'], 'minimum')} to ${one(['components[].position.x', 'components[].position.y'], 'maximum')}`,
    }
    expect(at('revision').type).toBe('integer')
    expect(Object.fromEntries(table(section(format, '## Limits'), 'Limit').map(([limit, value]) => [limit, value]))).toEqual(expected)
  })
})

describe('the numbers of a limit in the prose', () => {
  it.each([
    ['docs/board-format.md', `| \`components\` | yes | The parts of the system. At least ${one(['components'], 'minItems')}, at most ${LIMITS.components}. |`],
    [
      'docs/board-format.md',
      `| \`text\` | The answer, ${one(['responses.items[].text'], 'minLength')} to ${one(['responses.items[].text'], 'maxLength')} characters. |`,
    ],
    ['docs/board-format.md', `this revision added or changed for the item. Up to ${one(['responses.items[].changed'], 'maxItems')}. |`],
    ['docs/board-format.md', `The file is not JSON, is larger than ${grouped(LIMITS.fileBytes)} bytes, or is not an Anatomy board.`],
    ['docs/board-format.md', `never a board that the indents would take over ${grouped(LIMITS.fileBytes)} bytes.`],
    ['docs/board-format.md', `a patch of more than ${PATCH_LIMITS.ops} operations or ${grouped(PATCH_LIMITS.bytes)} bytes is refused.`],
    ['docs/board-format.md', `It takes at most ${MAX_SHOW_IDS} IDs.`],
    ['docs/authoring-guide.md', `Keep each \`label\` at most ${LIMITS.label} characters.`],
    ['docs/authoring-guide.md', `| \`text\` | The answer, at most ${one(['responses.items[].text'], 'maxLength')} characters. |`],
  ])('%s says: %s', (path, sentence) => {
    expect(docs[path], path).toContain(sentence)
  })
})

// The type of each item of a feedback file. The type check below fails when the union has a type that this list leaves out.
const FEEDBACK_TYPES = [
  'note',
  'question',
  'link',
  'reconnect',
  'new-part',
  'drawing',
  'shape',
  'arrow',
  'text',
  'sticky',
] as const satisfies readonly FeedbackItem['type'][]
const everyFeedbackType: [Exclude<FeedbackItem['type'], (typeof FEEDBACK_TYPES)[number]>] extends [never] ? true : false = true

describe('the feedback file in the authoring guide', () => {
  it('lists every type of a feedback item in its table, in the order of the type', () => {
    expect(everyFeedbackType).toBe(true)
    const rows = table(section(guideText, '## 9. The feedback file'), '`type`').flatMap(([types]) => spans(types!))
    expect(rows, 'the item type table of docs/authoring-guide.md').toEqual([...FEEDBACK_TYPES])
  })
})

describe('the examples of a patch and of the answers', () => {
  const source = { kind: 'agent-explanation' }
  const part = (id: string) => ({ id, label: id, summary: `The ${id}.`, source })
  const line = (id: string, from: string, to: string) => ({ id, from, to, kind: 'calls', label: id, source })
  /** The board that the examples of the documents talk about, at revision 3, with the connections that are given. */
  const shop = (...relationships: ReturnType<typeof line>[]) => ({
    format: 'anatomy-board',
    schemaVersion: 1,
    id: 'shop',
    revision: 3,
    title: 'The shop',
    goal: 'Learn how a charge moves.',
    scope: { includes: [], excludes: [] },
    components: [part('api'), part('payment'), part('queue')],
    relationships,
  })
  const feedback = readFeedback(
    JSON.stringify({
      format: 'anatomy-feedback',
      schemaVersion: 1,
      id: 'feedback-k2m9x0q4z7ab',
      boardId: 'shop',
      baseRevision: 3,
      createdAt: '2026-11-14T10:02:00.000Z',
      items: [
        { id: 'note-a1b2c3d4e5f6', type: 'question', text: 'What happens when the payment call times out?' },
        { id: 'edit-0p9o8i7u6y5t', type: 'reconnect' },
      ],
      withdrawn: [],
    }),
  )
  const firstJson = (text: string) => /```json\n([\s\S]*?)\n```/.exec(text)![1]!

  it.each([
    ['docs/board-format.md', section(format, '## Revise a board with a patch')],
    ['docs/authoring-guide.md', section(guideText, '## 8. Revise with a patch')],
  ])('applies the example patch of %s to the board it talks about', (path, text) => {
    const result = applyPatch({
      boardText: JSON.stringify(shop(line('api-to-payment', 'api', 'payment'))),
      patchText: firstJson(text),
      feedback,
      base: undefined,
      cascade: false,
    })
    expect(result.ok ? result.warnings : result.opErrors, `the example patch of ${path}`).toEqual([])
  })

  it.each([
    ['docs/board-format.md', section(format, '## Responses')],
    ['docs/authoring-guide.md', section(guideText, '### The responses block')],
  ])('opens a board with the example answers of %s, with no warning', (path, text) => {
    const board = { ...shop(line('api-to-payment', 'api', 'payment'), line('api-to-queue', 'api', 'queue')), ...JSON.parse(`{${firstJson(text)}}`) }
    const result = parseBoard(JSON.stringify(board))
    expect(result.ok ? result.warnings : result.errors, `the example answers of ${path}`).toEqual([])
  })

  it('names only operations that apply has, and every one of them', () => {
    const ops = Object.keys(OP_KEYS)
    expect(new Set(table(section(format, '### Operations'), '`op`').map(([op]) => spans(op!)[0])), 'the operations table of docs/board-format.md').toEqual(
      new Set(ops),
    )
    const guideOps = section(guideText, '## 8. Revise with a patch')
      .split('\n')
      .find((l) => l.startsWith('A patch is a JSON array of'))!
    expect(new Set(spans(guideOps)), 'the operations in docs/authoring-guide.md').toEqual(new Set(ops))
  })

  it('names only error codes that apply has', () => {
    const paragraph = format.split('\n').find((l) => l.startsWith('The codes are the `OpCode` type'))!
    const codes = spans(paragraph.slice(paragraph.indexOf(':')))
    expect(codes.length).toBeGreaterThan(10)
    expect(
      codes.filter((code) => !(OP_CODES as readonly string[]).includes(code)),
      'the error codes in docs/board-format.md',
    ).toEqual([])
  })
})
