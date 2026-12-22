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

export function lastInputWasKeyboard(): boolean {
  if (!listening && typeof window !== 'undefined') {
    listening = true
    const root = document.documentElement
    const from = (input: typeof lastInput) => () => {
      lastInput = input
      if (input === 'keyboard') root.setAttribute('data-input', 'key')
      else root.removeAttribute('data-input')
    }
    window.addEventListener('keydown', from('keyboard'), true)
    window.addEventListener('pointerdown', from('pointer'), true)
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

// Start listening as soon as the app loads, so the first answer is right.
lastInputWasKeyboard()
