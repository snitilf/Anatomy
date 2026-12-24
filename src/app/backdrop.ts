import type { MouseEvent, PointerEvent } from 'react'

/** What the last press in a dialog began on. */
let pressed: EventTarget | undefined

/**
 * Closes a native dialog for a click on its backdrop, which is the dialog element itself. The press must begin there too: words
 * selected up to the edge, or a button that is let go outside to take the press back, end with a click on the dialog as well.
 */
export const closeOnBackdrop = (close: () => void) => ({
  onPointerDown: (event: PointerEvent) => {
    pressed = event.target
  },
  onClick: (event: MouseEvent) => {
    if (event.target === event.currentTarget && pressed === event.target) close()
  },
})
