import type { Board } from '../board/schema'
import type { StepTarget, Target } from '../layer/model'
import { findStep, sameLit } from '../layer/steps'
import { focusParts } from '../board/focusParts'
import { fingerprintBoard } from '../layer/fingerprint'

/** Whether two targets are the same thing on this board. Two steps are when they are found at the same place. */
export function sameTarget(board: Board, a: Target, b: Target): boolean {
  if (a.type === 'board') return b.type === 'board'
  if (a.type !== 'step') return a.type === b.type && a.id === b.id
  if (b.type !== 'step' || a.id !== b.id) return false
  const at = findStep(board, a)
  return at === findStep(board, b) && (at !== undefined || (a.caption === b.caption && sameLit(a.highlight, b.highlight)))
}

/** The parts a step names in its short form. More than this are counted. */
const NAMED = 4

/** The place of a step: `Approve and pay, step 4`. A step that is gone has the number it was written about. */
export const stepPlace = (board: Board, target: StepTarget): string =>
  `${board.scenarios.find((s) => s.id === target.id)?.title ?? target.id}, step ${(findStep(board, target) ?? target.step) + 1}`

/** A step in words: `Approve and pay, step 4 (Payments, Ledger)`. A step that is gone is named as it was written about. */
function stepName(board: Board, target: StepTarget): string {
  const walkthrough = board.scenarios.find((s) => s.id === target.id)
  const at = findStep(board, target)
  const highlight = (at === undefined ? undefined : walkthrough?.steps[at]?.highlight) ?? target.highlight
  const names = focusParts(board, highlight).map((id) => board.components.find((c) => c.id === id)?.label ?? id)
  const more = names.length > NAMED + 1 ? names.length - NAMED : 0
  const list = more > 0 ? [...names.slice(0, NAMED), `${more} more`] : names
  return `${stepPlace(board, target)}${list.length > 0 ? ` (${list.join(', ')})` : ''}`
}

/** Where a note is, as a line beside it says: a step reads `on <walkthrough>, step 4 (<parts>)`. */
export function noteWhere(board: Board, target: Target): string {
  return target.type === 'step' ? `on ${targetName(board, target)}` : targetName(board, target)
}

/** The target of a note on a box. The edit that writes the note settles the board again. */
export const groupTarget = (board: Board, id: string): Target => ({ type: 'group', id, board: fingerprintBoard(board) })

/** False for a box that no part is in: it is on no map, so nothing leads to it. */
export const hasPage = (board: Board, target: Target): boolean => target.type !== 'group' || board.components.some((c) => c.group === target.id)

/** What a note is attached to, in words. Falls back to the ID when the part is gone. */
export function targetName(board: Board, target: Target): string {
  if (target.type === 'board') return 'The whole board'
  if (target.type === 'step') return stepName(board, target)
  if (target.type === 'component') return board.components.find((c) => c.id === target.id)?.label ?? target.id
  if (target.type === 'group') return board.groups.find((g) => g.id === target.id)?.label ?? target.id
  const r = board.relationships.find((x) => x.id === target.id)
  if (!r) return target.id
  const names = new Map(board.components.map((c) => [c.id, c.label]))
  return `${names.get(r.from) ?? r.from} to ${names.get(r.to) ?? r.to}: ${r.label}`
}
