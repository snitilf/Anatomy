import type { Layer } from '../layer/model'
import type { mergeLayers } from '../layer/merge'

/**
 * Work of another window that came in after steps were taken. Those steps are made again for it only when one is undone or
 * redone, so work that comes in costs one merge, not one for each step.
 */
interface Rebase {
  /** The layer on the page before the work came in, and after. */
  from: Layer
  to: Layer
  merge: typeof mergeLayers
  /** How many of the first steps of `past`, and of the last steps of `future`, were taken before the work came in. */
  past: number
  future: number
}

/** Earlier and later versions of the user layer, for undo and redo. Kept in memory only, per open board. */
export interface History {
  past: readonly Layer[]
  future: readonly Layer[]
  /** Work of another window that steps still have to be made again for, oldest first. */
  rebases?: readonly Rebase[]
}

export const HISTORY_LIMIT = 100

export const emptyHistory: History = { past: [], future: [] }

/** A history with only the rebases that some step still needs. */
function make(past: readonly Layer[], future: readonly Layer[], rebases: readonly Rebase[] = []): History {
  const left = rebases.filter((r) => r.past > 0 || r.future > 0)
  return left.length > 0 ? { past, future, rebases: left } : { past, future }
}

/** Remembers the layer before a change. A new change drops everything that could be redone. */
export function remember(history: History, before: Layer): History {
  const cut = Math.max(0, history.past.length + 1 - HISTORY_LIMIT)
  return make(
    [...history.past.slice(cut), before],
    [],
    history.rebases?.map((r) => ({ ...r, past: r.past - cut, future: 0 })),
  )
}

/**
 * One step back or forward. The step is made again for the work that came in after it. When it cannot be made, the layer stays
 * and nothing is left to undo or redo. The step that is taken is the page now, and the layer it leaves is up to date.
 */
function step(history: History, current: Layer, back: boolean): { layer: Layer; history: History } | undefined {
  const { past, future, rebases = [] } = history
  const at = past.length - 1
  let layer: Layer | undefined = back ? past[at] : future[0]
  if (!layer) return undefined
  for (const r of rebases) {
    if (layer && (back ? at < r.past : r.future >= future.length)) {
      const made = r.merge(r.from, r.to, layer)
      layer = made.ok ? made.layer : undefined
    }
  }
  if (!layer) return { layer: current, history: emptyHistory }
  const next = rebases.map((r) => (back ? { ...r, past: Math.min(r.past, at) } : { ...r, future: Math.min(r.future, future.length - 1) }))
  return { layer, history: back ? make(past.slice(0, -1), [current, ...future], next) : make([...past, current], future.slice(1), next) }
}

/** The layer to go back to, and the history after the step. Undefined when there is nothing to undo. */
export const stepBack = (history: History, current: Layer) => step(history, current, true)

export const stepForward = (history: History, current: Layer) => step(history, current, false)

/**
 * Notes that the layer on the page went from `from` to `to` by the work of another window, so every step is made again for it
 * when it is undone or redone. Work that comes in again before any step is taken joins the work before it.
 */
export function carryOver(history: History, from: Layer, to: Layer, merge: typeof mergeLayers): History {
  const { past, future, rebases = [] } = history
  if (past.length + future.length === 0) return history
  const last = rebases.at(-1)
  const joins = last?.to === from && last.past === past.length && last.future === future.length
  return make(past, future, joins ? [...rebases.slice(0, -1), { ...last, to }] : [...rebases, { from, to, merge, past: past.length, future: future.length }])
}

/** Changes every step and the work that came in after it alike, such as when the places of removed parts go. */
export function mapSteps(history: History, change: (layer: Layer) => Layer): History {
  return make(
    history.past.map(change),
    history.future.map(change),
    history.rebases?.map((r) => ({ ...r, from: change(r.from), to: change(r.to) })),
  )
}
