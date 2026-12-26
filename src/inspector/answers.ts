import type { Board } from '../board/schema'
import type { Layer, Response, Target } from '../layer/model'
import { stepTargetAt } from '../layer/steps'
import { groupTarget, hasPage } from '../notes/targets'
import { plainText } from '../text/markdown'
import type { PickerItem } from './pickerItems'

/** The agent's latest answer to one of the user's items. Answers are kept in the layer, so a later revision does not lose them. */
export function answerFor(layer: Pick<Layer, 'answers'> | undefined, id: string): Response | undefined {
  return layer?.answers.find((a) => a.id === id)?.response
}

/** Every target a note can be attached to, as picker rows. The steps of the walkthroughs are offered to a note that was on one. */
export function targetItems(board: Board, { steps = false } = {}): PickerItem[] {
  const names = new Map(board.components.map((c) => [c.id, c.label]))
  return [
    { value: 'board', label: 'The whole board' },
    ...(steps ? board.scenarios : []).flatMap((s) =>
      s.steps.map((step, i) => ({ value: `step:${s.id}:${i}`, label: `${s.title}, step ${i + 1}: ${plainText(step.caption)}`, group: 'Steps' })),
    ),
    ...board.groups.flatMap((g) => (hasPage(board, groupTarget(board, g.id)) ? [{ value: `group:${g.id}`, label: g.label, group: 'Groups' }] : [])),
    ...board.components.map((c) => ({ value: `component:${c.id}`, label: c.label, group: 'Parts' })),
    ...board.relationships.map((r) => ({
      value: `relationship:${r.id}`,
      label: `${r.label}: ${names.get(r.from) ?? r.from} to ${names.get(r.to) ?? r.to}`,
      group: 'Connections',
    })),
  ]
}

/** The target of a picker row. */
export function pickedTarget(board: Board, value: string): Target | undefined {
  if (value === 'board') return { type: 'board' }
  const [type, id = '', step = ''] = value.split(':')
  if (type === 'step') return stepTargetAt(board, id, Number(step))
  if (type === 'group') return groupTarget(board, id)
  return { type: type as 'component' | 'relationship', id }
}
