import { onMid } from './useMid'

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

/** A place focus can go: on the page, and not inside a part of it that is inert, such as the map under the Overview. */
const reachable = (el: HTMLElement | null): el is HTMLElement => el !== null && el.isConnected && !el.closest('[inert]')

/** The selected card, when the map is in reach. Giving it focus does not select it, so Escape still clears the selection (D243). */
function selectedCard(): HTMLElement | null {
  const card = document.querySelector<HTMLElement>('.react-flow__node.selected')
  return reachable(card) ? card : null
}

/** Call before the drawer closes, while it is still in reach: focus inside it goes back to the opener, the selected card, or the toggle. */
export function leaveDrawer() {
  if (!document.activeElement?.closest(DRAWER)) return
  const target = opener?.isConnected ? opener : (selectedCard() ?? document.querySelector<HTMLElement>('button[aria-controls="sidebar"]'))
  target?.focus({ preventScroll: true })
}

/**
 * Gives focus to a place that is never the page body, for a control that had it and is gone: the first button of another notice that
 * is still shown (when `notice`, the one being dismissed, is given). On the Map: the selected card, else the map, else the heading of the
 * drawer. On the Overview: the heading of the drawer, else the page. Nothing moves the view.
 */
export function focusInstead(options: { notice?: Element | null; fromDrawer?: boolean } = {}) {
  const others = [...document.querySelectorAll<HTMLElement>('[data-notice]')].filter((n) => n !== options.notice && !n.closest('[inert]'))
  const button = options.notice === undefined ? undefined : others[0]?.querySelector<HTMLElement>('button')
  const map = document.querySelector<HTMLElement>('[data-map-focus]')
  const heading = document.querySelector<HTMLElement>('[aria-label="Sidebar"]:not([inert]) h2[tabindex="-1"]')
  const page = document.querySelector<HTMLElement>('[data-testid="overview"]')
  const drawer = options.fromDrawer ? heading : null
  // On the Overview the reader was on the page, so the map of its Goal view comes after it.
  const target = (page ? [button ?? null, drawer, page] : [button ?? null, selectedCard(), reachable(map) ? map : null, drawer]).find(
    (el): el is HTMLElement => el !== null,
  )
  target?.focus({ preventScroll: true })
}
