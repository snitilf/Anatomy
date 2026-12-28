import anatomyText from '../../e2e/fixtures/anatomy.board.json?raw'
import urlShortenerText from '../../e2e/fixtures/url-shortener.board.json?raw'
import claudeCodeText from '../../e2e/fixtures/claude-code-harness.board.json?raw'
import llmText from '../../e2e/fixtures/how-an-llm-works.board.json?raw'
import refundText from '../../e2e/fixtures/refund-approval.board.json?raw'
import fortyText from '../../e2e/fixtures/forty-parts.board.json?raw'
import hubText from '../../e2e/fixtures/agent-loop-hub.board.json?raw'
import sixteenText from '../../e2e/fixtures/sixteen-parts.board.json?raw'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'

function load(text: string): Board {
  const r = parseBoard(text)
  if (!r.ok) throw new Error('example board is invalid')
  return r.board
}

export const anatomyBoard = (): Board => load(anatomyText)
export const claudeCodeBoard = (): Board => load(claudeCodeText)
export const refundBoard = (): Board => load(refundText)
export const urlShortenerBoard = (): Board => load(urlShortenerText)
/** The first Claude Code example, kept for its shape: one hub part with a connection to almost every other part. */
export const hubBoard = (): Board => load(hubText)

/** Every example board and e2e fixture, for checks that must hold on any board. */
export const allBoards = (): Board[] => [anatomyText, claudeCodeText, llmText, refundText, urlShortenerText, sixteenText, fortyText, hubText].map(load)

/** Every board in `src/examples` and `e2e/fixtures` that is valid, by file name. A broken fixture is left out. */
export function everyBoard(): [string, Board][] {
  const files = import.meta.glob(['../examples/*.board.json', '../../e2e/fixtures/*.board.json'], { query: '?raw', import: 'default', eager: true }) as Record<
    string,
    string
  >
  const found: [string, Board][] = []
  for (const [file, text] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const read = parseBoard(text)
    if (read.ok) found.push([file.slice(file.lastIndexOf('/') + 1), read.board])
  }
  return found
}

export const clone = <T>(v: T): T => structuredClone(v)
