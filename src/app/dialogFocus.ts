import type { KeyboardEvent } from 'react'
import { loadedBoardCode } from './boardCode'

const TABBABLE = 'a[href], button, input, select, textarea, summary, [tabindex]'

/** Keeps Tab inside a modal dialog: from the last stop it wraps to the first, and back, so focus never lands on nothing. */
export function keepTab(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled'))
  const [from, to] = event.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]]
  const active = document.activeElement
  if (active !== from && !(event.shiftKey && active === event.currentTarget)) return
  event.preventDefault()
  to?.focus()
}

/** The browser gives focus back to where it was as a dialog closes. When that was the page, or is gone, it goes to a place that is there. */
export function handBack(dialog: HTMLDialogElement) {
  const active = document.activeElement
  if (!dialog.open && (!active || active === document.body || dialog.contains(active))) loadedBoardCode()?.boardFocus.focusInstead()
}
