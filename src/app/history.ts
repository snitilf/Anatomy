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
  const past = cut > 0 ? history.past.slice(cut) : history.past
  const rebases = history.rebases?.map((r) => ({ ...r, past: Math.max(0, r.past - cut), future: 0 }))
  return make([...past, before], [], rebases)
}

/** A step made again for the work that came in after it. Undefined when it cannot be made. */
function rebased(step: Layer, rebases: readonly Rebase[]): Layer | undefined {
  let layer: Layer | undefined = step
  for (const { from, to, merge } of rebases) {
    if (!layer) return undefined
    const made = merge(from, to, layer)
    layer = made.ok ? made.layer : undefined
  }
  return layer
}

/**
 * The layer to go back to, and the history after the step. Undefined when there is nothing to undo. When the step cannot be made
 * with the work of another window, the layer stays and nothing is left to undo or redo.
 */
export function stepBack(history: History, current: Layer): { layer: Layer; history: History } | undefined {
  const at = history.past.length - 1
  const step = history.past[at]
  if (!step) return undefined
  const all = history.rebases ?? []
  const layer = rebased(
    step,
    all.filter((r) => at < r.past),
  )
  if (!layer) return { layer: current, history: emptyHistory }
  // The step that is undone is the page now, and the layer it leaves is up to date: nothing more is made again for either.
  const rebases = all.map((r) => ({ ...r, past: Math.min(r.past, at) }))
  return { layer, history: make(history.past.slice(0, -1), [current, ...history.future], rebases) }
}

export function stepForward(history: History, current: Layer): { layer: Layer; history: History } | undefined {
  const step = history.future[0]
  if (!step) return undefined
  const all = history.rebases ?? []
  const later = history.future.length - 1
  const layer = rebased(
    step,
    all.filter((r) => r.future > later),
  )
  if (!layer) return { layer: current, history: emptyHistory }
  const rebases = all.map((r) => ({ ...r, future: Math.min(r.future, later) }))
  return { layer, history: make([...history.past, current], history.future.slice(1), rebases) }
}

/**
 * Notes that the layer on the page went from `from` to `to` by the work of another window, so every step is made again for it
 * when it is undone or redone. Work that comes in again before any step is taken joins the work before it.
 */
export function carryOver(history: History, from: Layer, to: Layer, merge: typeof mergeLayers): History {
  const { past, future } = history
  if (past.length === 0 && future.length === 0) return history
  const rebases = history.rebases ?? []
  const last = rebases[rebases.length - 1]
  if (last && last.to === from && last.past === past.length && last.future === future.length) {
    return make(past, future, [...rebases.slice(0, -1), { ...last, to }])
  }
  return make(past, future, [...rebases, { from, to, merge, past: past.length, future: future.length }])
}

/** Changes every step and the work that came in after it alike, such as when the places of removed parts go. */
export function mapSteps(history: History, change: (layer: Layer) => Layer): History {
  const rebases = history.rebases?.map((r) => ({ ...r, from: change(r.from), to: change(r.to) }))
  return make(history.past.map(change), history.future.map(change), rebases)
}
