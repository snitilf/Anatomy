import type { LucideIcon } from 'lucide-react'
import type { Selection } from '../app/state'
import type { Board } from '../board/schema'
import { SKIP_REASON_TEXT } from '../feedback/summary'
import type { SkipReason } from '../feedback/types'
import { MARK_WORDS, markTitle } from '../layer/markWords'
import type { Layer } from '../layer/model'
import { itemState, STATE_WORD, type ItemState } from '../status/state'
import { targetName } from '../notes/targets'
import { itemIcon } from './itemGlyph'
import { partName } from './names'

export interface YoursRow {
  key: string
  icon: LucideIcon
  text: string
  where: string
  state: ItemState
  /** Why a send leaves the item out, for the tooltip of its glyph. Set only when the state is `skipped`. */
  reason?: string
  select: Selection
}

/** Everything the user made, newest last, as one list. A mark that a send leaves out comes after the others. */
export function yoursRows(board: Board, layer: Layer, skipped: ReadonlyMap<string, SkipReason>): YoursRow[] {
  const leftOut = new Set(skipped.keys())
  const name = (id: string) => partName(board, id, layer.proposals) ?? id
  const rows: YoursRow[] = []
  for (const n of layer.notes) {
    const select: Selection = n.target.type === 'board' ? { type: 'board' } : { type: n.target.type, id: n.target.id }
    rows.push({
      key: n.id,
      icon: itemIcon({ type: 'note', item: n }),
      text: n.text,
      where: targetName(board, n.target),
      state: itemState(board, layer, { type: 'note', item: n }),
      select,
    })
  }
  for (const l of layer.links) {
    rows.push({
      key: l.id,
      icon: itemIcon({ type: 'link', item: l }),
      text: l.label || 'Link',
      where: `${name(l.from)} to ${name(l.to)}`,
      state: itemState(board, layer, { type: 'link', item: l }),
      select: { type: 'link', id: l.id },
    })
  }
  for (const p of layer.proposals) {
    rows.push({
      key: p.id,
      icon: itemIcon({ type: 'proposal', item: p }),
      text: p.label,
      where: 'New part',
      state: itemState(board, layer, { type: 'proposal', item: p }),
      select: { type: 'proposal', id: p.id },
    })
  }
  const out: YoursRow[] = []
  for (const m of layer.marks) {
    const state = itemState(board, layer, { type: 'mark', item: m }, leftOut)
    const reason = skipped.get(m.id)
    const row: YoursRow = {
      key: m.id,
      icon: itemIcon({ type: 'mark', item: m }),
      text: markTitle(m),
      where: state === 'skipped' ? STATE_WORD.skipped : MARK_WORDS[m.kind],
      state,
      select: { type: 'mark', id: m.id },
    }
    if (state === 'skipped' && reason) row.reason = SKIP_REASON_TEXT[reason]
    ;(state === 'skipped' ? out : rows).push(row)
  }
  for (const e of layer.reconnects) {
    const r = board.relationships.find((x) => x.id === e.relationshipId)
    if (r)
      rows.push({
        key: e.id,
        icon: itemIcon({ type: 'reconnect', item: e }),
        text: r.label,
        where: 'Moved connection',
        state: itemState(board, layer, { type: 'reconnect', item: e }),
        select: { type: 'relationship', id: r.id },
      })
  }
  return [...rows, ...out]
}
