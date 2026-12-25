import { loadedBoardCode } from './boardCode'

/**
 * Call before a notice goes, from the button that was pressed in it: focus moves to the first button of another notice, else to the title of the
 * page that has no board, else to the board.
 */
export function leaveNotice(pressed: HTMLElement) {
  const own = pressed.closest('[data-notice]')
  const other = [...document.querySelectorAll('[data-notice]')].find((n) => n !== own && !n.closest('[inert]'))?.querySelector('button')
  const title = document.getElementById('home-title')
  if (other) other.focus({ preventScroll: true })
  else if (title) title.focus({ preventScroll: true })
  else loadedBoardCode()?.boardFocus.focusInstead()
}
