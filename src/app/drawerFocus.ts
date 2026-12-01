import { onMid } from './usePhone'

/** The control that opened the drawer, so Escape can give focus back to it. */
let opener: HTMLElement | null = null
/** A selection the drawer must not open for: a card picked up on the map, or a mark just drawn. Only a click on it opens the drawer. */
let quiet: string | undefined

const DRAWER = 'aside[data-drawer]'

/** Call as the drawer opens from its toggle: remembers where focus was, and moves it to the drawer's heading. */
export function enterDrawer() {
  const active = document.activeElement
  opener = active instanceof HTMLElement && active !== document.body ? active : null
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`${DRAWER} h2`)?.focus())
}

/** Call when the drawer opens another way, such as a picked part: the old opener is no place to send focus back to. */
export function forgetOpener() {
  opener = null
}

/** Call just before a selection that must not open the drawer. Only the drawer at mid width reads it, so it is kept only there. */
export function selectQuietly(type: string, id: string) {
  quiet = onMid() ? `${type}:${id}` : undefined
}

/** Whether the selection with this key was made quietly. Any selection that comes next ends the quiet. */
export function takeQuiet(key: string) {
  const was = quiet === key
  quiet = undefined
  return was
}

/** Call before the drawer closes, while it is still in reach: focus inside it goes back to the opener, the selected card, or the toggle. */
export function leaveDrawer() {
  if (!document.activeElement?.closest(DRAWER)) return
  // The map is inert under the Overview, so a selected card there is no place to send focus.
  const card = document.querySelector<HTMLElement>('.react-flow__node.selected')
  const target = opener?.isConnected ? opener : card && !card.closest('[inert]') ? card : document.querySelector<HTMLElement>('button[aria-controls="sidebar"]')
  target?.focus({ preventScroll: true })
}
