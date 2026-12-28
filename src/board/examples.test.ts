import { describe, expect, it } from 'vitest'
import guide from '../../docs/authoring-guide.md?raw'
import { EXAMPLES } from '../app/examples'
import { readFeedback } from './advice'
import { parseBoard } from './validate'

const texts = import.meta.glob('../examples/**/*.board.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('every bundled example board', () => {
  it('finds the examples', () => {
    expect(Object.keys(texts).length).toBeGreaterThanOrEqual(3)
  })

  it.each(Object.entries(texts))('%s passes the full validator without warnings', (_path, text) => {
    const result = parseBoard(text)
    expect(result.ok ? result.warnings : result.errors).toEqual([])
  })
})

describe('the examples offered to the user', () => {
  it('list every bundled board', () => {
    const ids = Object.values(texts).map((text) => (JSON.parse(text) as { id: string }).id)
    expect(EXAMPLES.map((e) => e.boardId).sort()).toEqual(ids.sort())
  })
})

describe('the examples as a first look at the app', () => {
  const boards = EXAMPLES.map((e) => {
    const parsed = parseBoard(texts[`../examples/${e.fileName}`]!)
    if (!parsed.ok) throw new Error(`${e.fileName} is not valid`)
    return [e.id, parsed.board] as const
  })

  it.each(boards)('%s has 6 to 12 parts, most of them in groups, and a few short walkthroughs', (_id, board) => {
    expect(board.components.length).toBeGreaterThanOrEqual(6)
    expect(board.components.length).toBeLessThanOrEqual(12)
    expect(board.groups.length).toBeGreaterThanOrEqual(2)
    expect(board.components.filter((c) => c.group).length).toBeGreaterThan(board.components.length / 2)
    expect(board.scenarios.length).toBeGreaterThanOrEqual(2)
    for (const { steps } of board.scenarios) {
      expect(steps.length).toBeGreaterThanOrEqual(3)
      expect(steps.length).toBeLessThanOrEqual(6)
    }
  })

  it.each(boards)('%s leaves nothing open: a visitor meets no question, assumption or unknown', (_id, board) => {
    expect(board.items).toEqual([])
    expect(board.relationships.filter((r) => r.kind === 'unknown')).toEqual([])
  })

  it.each(boards)('%s says little at a time', (_id, board) => {
    const long = (texts: string[], most: number) => texts.filter((text) => text.length > most)
    expect(long([...board.components.map((c) => c.summary), ...board.groups.map((g) => g.description ?? '')], 70)).toEqual([])
    expect(
      long(
        [...board.components, ...board.relationships].map((c) => c.explanation ?? ''),
        300,
      ),
    ).toEqual([])
    expect(
      long(
        board.scenarios.flatMap((s) => s.steps.map((step) => step.caption)),
        110,
      ),
    ).toEqual([])
  })

  it.each(boards)('%s lights the lines between the parts of a step, each with both its ends', (_id, board) => {
    const lines = new Map(board.relationships.map((r) => [r.id, r]))
    for (const { title, steps } of board.scenarios)
      for (const { highlight, caption } of steps) {
        const lit = highlight.flatMap((id) => lines.get(id) ?? [])
        const parts = highlight.filter((id) => !lines.has(id))
        if (parts.length > 1) expect(lit.length, `${title}: ${caption}`).toBeGreaterThan(0)
        for (const line of lit) expect(parts, `${title}: ${caption}`).toEqual(expect.arrayContaining([line.from, line.to]))
      }
  })

  it('the Claude Code board cites the documentation, by a label: a path names a file, and the documentation is none', () => {
    const claude = boards.find(([id]) => id === 'claude-code')![1]
    for (const { source } of [...claude.components, ...claude.relationships]) {
      expect(source.kind).toBe('documented-intent')
      for (const reference of source.references) expect(reference).not.toHaveProperty('path')
    }
  })

  it('name no version of a model, which would soon be an old one', () => {
    for (const text of Object.values(texts)) expect(text).not.toMatch(/(Opus|Sonnet|Haiku|Fable|GPT|Gemini)[ -]?\d/)
  })
})

describe('authoring guide', () => {
  const section = (title: string) => guide.slice(guide.indexOf(title))
  const firstJson = (text: string) => /```json\n([\s\S]*?)\n```/.exec(text)?.[1] ?? ''

  it('contains a minimal example that passes the full validator', () => {
    const block = firstJson(section('Minimal valid example'))
    const result = parseBoard(block)
    expect(result.ok ? result.warnings : result.errors).toEqual([])
  })

  it('gives a feedback file, a patch, and a responses block that parse', () => {
    expect(readFeedback(firstJson(section('The feedback file')))).toMatchObject({ id: 'feedback-k2m9x0q4z7ab' })
    expect(Array.isArray(JSON.parse(firstJson(section('Revise with a patch'))))).toBe(true)
    expect(JSON.parse(`{${firstJson(section('### The responses block'))}}`)).toHaveProperty('responses.respondsTo', 'feedback-k2m9x0q4z7ab')
  })
})
