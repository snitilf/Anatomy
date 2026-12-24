import type { IconComponent } from '../icons/Icon'
import type { Selection } from '../app/state'
import type { Board } from '../board/schema'
import { MARK_WORDS, markTitle } from '../layer/markWords'
import type { Layer, StepTarget } from '../layer/model'
import { itemState, STATE_WORD, type ItemState } from '../status/state'
import { selectionOfTarget } from '../notes/review'
import { noteWhere } from '../notes/targets'
import { itemIcon } from './itemGlyph'

export interface YoursRow {
  key: string
  icon: IconComponent
  text: string
  where: string
  state: ItemState
  select: Selection
  /** The walkthrough step a note is on, which a press plays. */
  step?: StepTarget
}

/** Everything the user made, newest last, as one list. A mark that a send leaves out comes after the others. */
export function yoursRows(board: Board, layer: Layer, leftOut: ReadonlySet<string>): YoursRow[] {
  const rows: YoursRow[] = []
  for (const n of layer.notes) {
    rows.push({
      key: n.id,
      icon: itemIcon({ type: 'note', item: n }),
      text: n.text,
      where: noteWhere(board, n.target),
      state: itemState(board, layer, { type: 'note', item: n }),
      select: selectionOfTarget(n.target),
      ...(n.target.type === 'step' ? { step: n.target } : {}),
    })
  }
  const out: YoursRow[] = []
  for (const m of layer.marks) {
    const state = itemState(board, layer, { type: 'mark', item: m }, leftOut)
    const row: YoursRow = {
      key: m.id,
      icon: itemIcon({ type: 'mark', item: m }),
      text: markTitle(m),
      where: state === 'skipped' ? STATE_WORD.skipped : MARK_WORDS[m.kind],
      state,
      select: { type: 'mark', id: m.id },
    }
    ;(state === 'skipped' ? out : rows).push(row)
  }
  return [...rows, ...out]
}
