import anatomyText from '../examples/anatomy.board.json?raw'
import urlShortenerText from '../../e2e/fixtures/url-shortener.board.json?raw'
import claudeCodeText from '../examples/claude-code-harness.board.json?raw'
import llmText from '../examples/how-an-llm-works.board.json?raw'
import refundText from '../../e2e/fixtures/refund-approval.board.json?raw'
import fortyText from '../../e2e/fixtures/forty-parts.board.json?raw'
import hubText from '../../e2e/fixtures/agent-loop-hub.board.json?raw'
import sixteenText from '../../e2e/fixtures/sixteen-parts.board.json?raw'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import type { LooseJson } from '../util/json.ts'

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

export const clone = <T>(v: T): T => structuredClone(v)

/** A copy of a value read back as loose JSON, to be changed by path and broken on purpose. */
export const loose = (v: unknown): LooseJson => JSON.parse(JSON.stringify(v))
