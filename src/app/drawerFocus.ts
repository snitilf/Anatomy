/** The control that opened the drawer, so Escape can give focus back to it. */
let opener: HTMLElement | null = null

const DRAWER = 'aside[data-drawer]'

/** Call as the drawer opens from its toggle: remembers where focus was, and moves it to the drawer's heading. */
export function enterDrawer() {
  const active = document.activeElement
  opener = active instanceof HTMLElement && active !== document.body ? active : null
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`${DRAWER} h2`)?.focus())
}

/** Call before the drawer closes, while it is still in reach: focus inside it goes back to the opener, or to the toggle. */
export function leaveDrawer() {
  if (!document.activeElement?.closest(DRAWER)) return
  const target = opener?.isConnected ? opener : document.querySelector<HTMLElement>('button[aria-controls="sidebar"]')
  target?.focus()
}
