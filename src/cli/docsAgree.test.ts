import { lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentReadme, SEND_PROMPT } from '../app/agentReadme'
import { usage } from './anatomy'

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
  'docs/architecture.md': read('docs/architecture.md'),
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
    expect(docs['README.md']).toContain(
      '1. Install the command, as the section "Install" of [the command](docs/command.md) says, then open a terminal in your project folder and run `anatomy`.',
    )
    expect(docs['README.md']).toContain(
      '2. If you do not use the command, click **Open folder** and pick your project, or paste its path when your browser has no folder picker.',
    )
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
