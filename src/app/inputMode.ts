/**
 * Whether the last input was a key or a pointer. Motion that a pointer starts may play; motion that a key starts
 * does not, because keys repeat and an animation would lag behind them. It marks the root (`data-input="key"`), where
 * tokens.css sets every time to nothing; a script that moves something asks `lastInputWasKeyboard`.
 *
 * It also marks the page while a list scrolls under a pointer that has not moved (`data-scrolled-under` on the root), so a
 * hover fill does not jump from row to row. A real movement of the pointer takes the mark off.
 */
let lastInput: 'keyboard' | 'pointer' = 'pointer'
let listening = false
/** The same, but blind to the keys that say nothing about how a person works: Escape, and a modifier on its own. */
let hand: 'keyboard' | 'pointer' = 'pointer'
/** The last key, or nothing after a press of the pointer. */
let lastKey = ''
const NEUTRAL = new Set(['Escape', 'Shift', 'Control', 'Alt', 'Meta'])

export function lastInputWasKeyboard(): boolean {
  if (!listening && typeof window !== 'undefined') {
    listening = true
    const root = document.documentElement
    window.addEventListener(
      'keydown',
      (event) => {
        // A key that an input method takes, such as Escape to drop the word it is composing, is no key of the app, nor of a
        // library in it. Some browsers send it with `isComposing` already false, and mark it with 229.
        if (event.isComposing || event.keyCode === 229) return event.stopImmediatePropagation()
        lastInput = 'keyboard'
        root.setAttribute('data-input', 'key')
        lastKey = event.key
        if (!NEUTRAL.has(event.key)) hand = 'keyboard'
      },
      true,
    )
    window.addEventListener(
      'pointerdown',
      () => {
        lastInput = hand = 'pointer'
        root.removeAttribute('data-input')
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

/** Whether the person is on the keyboard, which decides whether a focus that was moved for them shows its ring. */
export function onKeyboard(): boolean {
  lastInputWasKeyboard()
  return hand === 'keyboard'
}

/** Whether the person moved the focus with a key, and not the app, which gives it back or puts it on a first control. */
export const focusWasMoved = () => /^(Tab|Arrow.*|Home|End)$/.test(lastKey)

// Start listening as soon as the app loads, so the first answer is right.
lastInputWasKeyboard()
