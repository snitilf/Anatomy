import { onKeyboard } from './inputMode'
import { onMid } from './useMid'

/** The control the user opened the drawer with, so closing it can give focus back there. */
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

/** The drawer opened by itself: the control that opened it some other time is no place to send focus back to. */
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

/** The selected card or line, when the map is in reach. Giving it focus does not select it, so Escape still clears the selection (D243). */
function selectedOnMap(): HTMLElement | null {
  const picked = document.querySelector<HTMLElement>('.react-flow__node.selected, .react-flow__edge.selected')
  return reachable(picked) ? picked : null
}

/** The map itself, when it is in reach: where focus rests when it has no better place. Never a card. */
export function mapItself(): HTMLElement | null {
  const map = document.querySelector<HTMLElement>('[data-map-focus]')
  return reachable(map) ? map : null
}

export const panelHeading = () => document.querySelector<HTMLElement>('[aria-label="Sidebar"]:not([inert]) h2[tabindex="-1"]')

/** Moves focus without moving anything else. The ring shows only to a person on the keyboard. */
export function focusByHand(target: HTMLElement | null | undefined) {
  target?.focus({ preventScroll: true, focusVisible: onKeyboard() })
}

/** What was closed or put down gave focus back to nothing: it goes to a place that is there, and the next key works from it. */
export function focusIfNone() {
  if (!document.activeElement || document.activeElement === document.body) focusInstead()
}

/** Escape leaves a note field for the thing on the map the note is about. The words stay in the field. */
export function leaveField(field: HTMLElement) {
  field.blur()
  focusInstead({ fromDrawer: true })
}

/** Call before the drawer closes, while it is still in reach: focus inside it goes back to the opener, the map, or the toggle. */
export function leaveDrawer() {
  if (!document.activeElement?.closest(DRAWER)) return
  focusByHand(opener?.isConnected ? opener : (mapItself() ?? document.querySelector<HTMLElement>('button[aria-controls="sidebar"]')))
}

/**
 * Gives focus to a place that is never the page body, for a control that had it and is gone. On the Map: what is selected, else the
 * map, else the heading of the drawer. On the Overview: the heading of the drawer, else the page. Nothing moves the view.
 */
export function focusInstead(options: { fromDrawer?: boolean } = {}) {
  const page = document.querySelector<HTMLElement>('[data-testid="overview"]')
  const drawer = options.fromDrawer ? panelHeading() : null
  // On the Overview the reader was on the page, so the map of its Goal view comes after it.
  focusByHand(page ? (drawer ?? page) : (selectedOnMap() ?? mapItself() ?? drawer))
}
