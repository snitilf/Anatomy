import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { attributionProblems } from './commit-msg.ts'
import { trackedFiles, trackedText } from './lib/tracked.ts'

const root = process.cwd()

/**
 * The paths that never belong in the repository: the settings and instructions of the agents that build Anatomy, and the private
 * workspace around it (plans, the board, decisions, session notes). The repository holds product code, tests and product documentation.
 */
const PRIVATE: readonly { pattern: RegExp; what: string }[] = [
  { pattern: /(?:^|\/)\.(?:claude|cursor|codex|agents|gemini|windsurf|aider[^/]*)\//, what: 'an agent settings folder' },
  { pattern: /(?:^|\/)(?:\.cursorrules|\.windsurfrules|GEMINI\.md|copilot-instructions\.md)$/, what: 'agent instructions' },
  {
    pattern: /^(?!AGENTS\.md$)(?:.*\/)?AGENTS\.md$/,
    what: 'agent instructions: only the root AGENTS.md, a link to CLAUDE.md that src/cli/docsAgree.test.ts keeps, is allowed',
  },
  {
    pattern: /^(?!CLAUDE\.md$)(?:.*\/)?CLAUDE\.md$/,
    what: 'agent instructions: only the root CLAUDE.md, the guide for the agents of people who use Anatomy, is allowed',
  },
  { pattern: /^(?:PRODUCT|DESIGN)\.md$/, what: 'a brief of the private workspace' },
  { pattern: /(?:^|\/)(?:BOARD|DECISIONS|ACCEPTANCE)\.md$/, what: 'the private board or decision record' },
  { pattern: /(?:^|\/)PLAN[^/]*\.md$/, what: 'a plan' },
  { pattern: /(?:^|\/)M\d+(?:-[^/]*)?\.md$/, what: 'a milestone file' },
  { pattern: /(?:^|\/)(?:SESSION|HANDOFF|RETRO|NOTES)[^/]*\.md$/i, what: 'session notes' },
  { pattern: /^(?:milestones|journal|personal-docs|experiments|scratch|qa|review|docs\/agents)\//, what: 'a folder of the private workspace' },
  { pattern: /^(?:skills-lock|t3)\.json$/, what: 'a file of the private workspace' },
]

/** Why a tracked path does not belong in the repository, or undefined. */
function privatePath(path: string): string | undefined {
  return PRIVATE.find(({ pattern }) => pattern.test(path))?.what
}

describe('the files in the repository', () => {
  it('knows the agent and workspace files when it sees them', () => {
    for (const path of [
      '.claude/settings.json',
      'src/.cursor/rules.mdc',
      '.agents/skills/x/SKILL.md',
      'docs/AGENTS.md',
      'src/CLAUDE.md',
      'PRODUCT.md',
      'DESIGN.md',
      'docs/BOARD.md',
      'DECISIONS.md',
      'PLAN-REDESIGN-2.md',
      'M6-usefulness.md',
      'SESSION-2026-12-04.md',
      'notes.md',
      'milestones/BOARD.md',
      'journal/2026-12-04.md',
      '.github/copilot-instructions.md',
      't3.json',
    ])
      expect(privatePath(path), path).toBeDefined()
    for (const path of [
      'AGENTS.md',
      'CLAUDE.md',
      'docs/design.md',
      'skills/anatomy/SKILL.md',
      'src/app/agentReadme.ts',
      'docs/command.md',
      'src/board/plan.ts',
    ])
      expect(privatePath(path), path).toBeUndefined()
  })

  it('holds no agent settings, agent instructions, or file of the private workspace', () => {
    const found = trackedFiles(root).flatMap((path) => {
      const what = privatePath(path)
      return what === undefined ? [] : [`${path}: ${what}`]
    })
    expect(found, 'keep these files outside the repository').toEqual([])
  })

  it('ignores the agent settings folder that the tools write into the checkout', () => {
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toMatch(/^\.claude\/$/m)
  })

  it('has no AI attribution line in any file', () => {
    // These two hold attribution lines on purpose, as the cases of the check.
    const cases = new Set(['scripts/commitMsg.test.ts', 'scripts/prText.test.ts'])
    const found = trackedText(root)
      .filter(({ path }) => !cases.has(path))
      .flatMap(({ path, text }) => attributionProblems(text).map((problem) => `${path} ${problem}`))
    expect(found).toEqual([])
  })
})
