import type { Board } from '../board/schema'
import type { UserItem, Layer, Note } from '../layer/model'
import { linkStatus, noteStatus, wasSent } from '../layer/status'
import { must } from '../util/must.ts'

/**
 * Where an item the user made stands in the round trip to the agent. Every place that shows the state reads it from here,
 * so the same state always gets the same glyph and the same word.
 */
export const ITEM_STATES = ['unsent', 'skipped', 'sent', 'answered', 'kept', 'adopted', 'declined', 'outdated', 'relinking'] as const
export type ItemState = (typeof ITEM_STATES)[number]

export const STATE_WORD: Record<ItemState, string> = {
  unsent: 'Not sent',
  skipped: 'Left out',
  sent: 'Sent',
  answered: 'Answered',
  kept: 'Kept',
  adopted: 'Adopted',
  declined: 'Declined',
  outdated: 'Possibly outdated',
  relinking: 'Needs relinking',
}

/**
 * The color of each state, one per state. The plain token is for the glyph and the -text token is for the word.
 * Not sent is still only the user's, so it is sky. Sent, declined and left out wait on nothing, so they are neutral. An answer is
 * what needs the user, so it is coral. Kept and adopted are done, so they are sage. A part that may be out of date, or a
 * link that lost its part, needs a check, so they are amber.
 */
export const STATE_TONE: Record<ItemState, { glyph: string; text: string }> = {
  unsent: { glyph: '--yours', text: '--yours-text' },
  skipped: { glyph: '--fg-3', text: '--fg-3' },
  sent: { glyph: '--fg-3', text: '--fg-3' },
  answered: { glyph: '--attention', text: '--attention-text' },
  kept: { glyph: '--success', text: '--success-text' },
  adopted: { glyph: '--success', text: '--success-text' },
  declined: { glyph: '--fg-3', text: '--fg-3' },
  outdated: { glyph: '--warning', text: '--warning-text' },
  relinking: { glyph: '--warning', text: '--warning-text' },
}

/** The color of a state's word, or of a count that sits with its glyph, as a style a component can set. */
export const stateTextColor = (state: ItemState): { color: string } => ({ color: `var(${STATE_TONE[state].text})` })

/** What each state means, in words a visitor can act on. The status key lists them next to the glyphs. */
export const STATE_MEANING: Record<ItemState, string> = {
  unsent: 'Goes out with your next Send.',
  skipped: 'Says nothing your agent can use. Add a note.',
  sent: 'Your agent has it, with no answer yet.',
  answered: 'Your agent replied. Read it in Review.',
  kept: 'You kept the reply. It stays in Details.',
  adopted: 'Your agent used it in the board.',
  declined: 'Your agent chose not to use it.',
  outdated: 'Changed on the board since you wrote it.',
  relinking: 'What it was on is gone. Link it again.',
}

/**
 * Which state wins when an item, or the notes on one part, have more than one. An item that cannot be acted on comes first.
 * Then the agent's answer, which is new and which resolves the item. Then a part that changed, then what still has to be
 * sent, then what was sent. A reply the user kept is settled, so it comes last. The first in this list wins.
 */
const PRIORITY: readonly ItemState[] = ['relinking', 'answered', 'declined', 'adopted', 'outdated', 'unsent', 'skipped', 'sent', 'kept']

type StateLayer = Pick<Layer, 'answers' | 'sent'> & Partial<Pick<Layer, 'proposals' | 'notes' | 'links' | 'kept'>>

/** The kept answers of the last layer asked about, as a set, so the states of a whole layer do not search the list per item. */
let kept: [readonly string[], Set<string>] = [[], new Set()]
const keptSet = (list: readonly string[]) => (kept[0] === list ? kept : (kept = [list, new Set(list)]))[1]

/** The agent's status for the item, when it has answered it. A reply the user kept no longer waits in Review. */
function answerState(layer: Pick<Layer, 'answers'> & Partial<Pick<Layer, 'kept'>>, id: string): ItemState | undefined {
  const status = layer.answers.find((a) => a.id === id)?.response.status
  return status === 'answered' && layer.kept && keptSet(layer.kept).has(id) ? 'kept' : status
}

/** The state of one item that is on the map. `leftOut` holds the marks a send would skip now. They only ever replace Not sent. */
export function itemState(board: Board, layer: StateLayer, entry: UserItem, leftOut?: ReadonlySet<string>): ItemState {
  if (entry.type === 'note' && noteStatus(board, entry.item) === 'needs-relinking') return 'relinking'
  if (entry.type === 'link' && linkStatus(board, { proposals: layer.proposals ?? [] }, entry.item) === 'needs-relinking') return 'relinking'
  const answer = answerState(layer, entry.item.id)
  if (answer) return answer
  if (entry.type === 'note' && noteStatus(board, entry.item) === 'possibly-outdated') return 'outdated'
  return wasSent(layer, entry.item) ? 'sent' : leftOut?.has(entry.item.id) ? 'skipped' : 'unsent'
}

/** The state of a note. */
export function noteState(board: Board, layer: StateLayer, note: Note): ItemState {
  return itemState(board, layer, { type: 'note', item: note })
}

/** The state that wins among several. */
export function topState(states: Iterable<ItemState>): ItemState | undefined {
  let best: ItemState | undefined
  for (const s of states) if (best === undefined || PRIORITY.indexOf(s) < PRIORITY.indexOf(best)) best = s
  return best
}

/** For each part, the state that wins among the notes and questions attached to it, and how many of them are in it. */
export function partStates(board: Board, layer: StateLayer & Pick<Layer, 'notes'>): Map<string, { state: ItemState; count: number }> {
  const found = new Map<string, ItemState[]>()
  for (const note of layer.notes) {
    if (note.target.type !== 'component') continue
    const list = found.get(note.target.id) ?? []
    list.push(noteState(board, layer, note))
    found.set(note.target.id, list)
  }
  const out = new Map<string, { state: ItemState; count: number }>()
  for (const [id, states] of found) {
    const state = must(topState(states))
    out.set(id, { state, count: states.filter((s) => s === state).length })
  }
  return out
}

/** The name of the badge on a part: how many notes and questions are on it, and the state that wins among them. */
export function noteBadgeLabel(total: number, state: ItemState, inState: number): string {
  const what = total === 1 ? 'note or question' : 'notes or questions'
  const word = STATE_WORD[state].toLowerCase()
  return inState === total ? `${total} ${what} from you, ${word}` : `${total} ${what} from you, ${inState} ${word}`
}
