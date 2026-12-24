/**
 * Whether the last input was a key or a pointer. Motion that a pointer starts may play; motion that a key starts
 * does not, because keys repeat and an animation would lag behind them. It marks the root (`data-input="key"`), where
 * tokens.css sets every time to nothing; a script that moves something asks `lastInputWasKeyboard`.
 *
 * It also decides whether the focus ring shows (`data-rings` on the root): after Tab, or an arrow key, Home or End that
 * moved the focus, until the next press of the pointer.
 *
 * It also marks the page while a list scrolls under a pointer that has not moved (`data-scrolled-under` on the root), so a
 * hover fill does not jump from row to row. A real movement of the pointer takes the mark off.
 */
let lastInput: 'keyboard' | 'pointer' = 'pointer'
let listening = false
/** The last key, or nothing after a press of the pointer. */
let lastKey = ''

export function lastInputWasKeyboard(): boolean {
  if (!listening && typeof window !== 'undefined') {
    listening = true
    const root = document.documentElement
    const rings = (show: boolean) => root.toggleAttribute('data-rings', show)
    window.addEventListener(
      'keydown',
      (event) => {
        // A key that an input method takes, such as Escape to drop the word it is composing, is no key of the app, nor of a
        // library in it. Some browsers send it with `isComposing` already false, and mark it with 229.
        if (event.isComposing || event.keyCode === 229) return event.stopImmediatePropagation()
        lastInput = 'keyboard'
        root.setAttribute('data-input', 'key')
        lastKey = event.key
        // Tab asks for the ring as it goes down. An arrow, Home or End asks only once it has moved the focus, below.
        if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) rings(true)
      },
      true,
    )
    window.addEventListener('focusin', () => focusWasMoved() && rings(true), true)
    window.addEventListener(
      'pointerdown',
      () => {
        lastInput = 'pointer'
        root.removeAttribute('data-input')
        rings(false)
        lastKey = ''
      },
      true,
    )
    const under = () => root.setAttribute('data-scrolled-under', '')
    window.addEventListener('wheel', under, { capture: true, passive: true })
    window.addEventListener('scroll', under, { capture: true, passive: true })
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.movementX || event.movementY) root.removeAttribute('data-scrolled-under')
      },
      { capture: true, passive: true },
    )
  }
  return lastInput === 'keyboard'
}

/**
 * Whether the focus ring shows: the user moved the focus with a key and has not pressed the pointer since. A focus that the
 * app moves passes this on as `focusVisible`, so no other key, Escape and Enter included, brings a ring up or takes one away.
 */
export function ringsShow(): boolean {
  lastInputWasKeyboard()
  return document.documentElement.hasAttribute('data-rings')
}

/** Whether the person moved the focus with a key, and not the app, which gives it back or puts it on a first control. */
export const focusWasMoved = () => /^(Tab|Arrow.*|Home|End)$/.test(lastKey)

// Start listening as soon as the app loads, so the first answer is right.
lastInputWasKeyboard()
