import { listenForOnePress } from './onePress'

/**
 * Whether the last input was a key or a pointer. Motion that a pointer starts may play; motion that a key starts
 * does not, because keys repeat and an animation would lag behind them. It marks the root (`data-input="key"`), where
 * tokens.css sets every time to nothing; a script that moves something asks `lastInputWasKeyboard`.
 *
 * It also decides whether the focus ring shows (`data-rings` on the root): after Tab, or an arrow key, Home or End that
 * moved the focus, until the next press of the pointer.
 *
 * It also marks the page while something scrolls under a pointer that has not moved, when another control comes up under one,
 * and at a touch (`data-still` on the root), so no hover jumps from row to row and none stays after a tap
 * (scripts/lib/hoverGate.ts). A real movement of a mouse or a pen takes the mark off.
 *
 * Enter acts as it goes down, and the browser shows no press for it, so the control that has the focus is marked for a moment.
 */
let lastInput: 'keyboard' | 'pointer' = 'pointer'
let listening = false
/** The last key, or nothing after a press of the pointer. */
let lastKey = ''
/** Where the pointer last was, and the control it was on. */
let pointer: { x: number; y: number; on: Element | null } | undefined

export function lastInputWasKeyboard(): boolean {
  if (!listening && typeof window !== 'undefined') {
    listening = true
    listenForOnePress()
    const root = document.documentElement
    const still = () => root.setAttribute('data-still', '')
    const rings = (show: boolean) => root.toggleAttribute('data-rings', show)
    const on = <K extends keyof WindowEventMap>(name: K, act: (event: WindowEventMap[K]) => void) =>
      window.addEventListener(name, act, { capture: true, passive: true })
    on('keydown', (event) => {
      // A key that an input method takes, such as Escape to drop the word it is composing, is no key of the app, nor of a
      // library in it. Some browsers send it with `isComposing` already false, and mark it with 229.
      if (event.isComposing || event.keyCode === 229) return event.stopImmediatePropagation()
      lastInput = 'keyboard'
      root.setAttribute('data-input', 'key')
      lastKey = event.key
      // Tab asks for the ring as it goes down. An arrow, Home or End asks only once it has moved the focus, below.
      if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) rings(true)
      const at = document.activeElement
      if (event.key !== 'Enter' || !at?.matches('button')) return
      at.setAttribute('data-entered', '')
      // From the frame that draws the press: after a long one the moment would be over before anything shows.
      requestAnimationFrame(() => setTimeout(() => at.removeAttribute('data-entered'), 150))
    })
    on('focusin', () => {
      if (focusWasMoved()) rings(true)
    })
    on('pointerdown', (event) => {
      if (event.pointerType === 'touch') still()
      lastInput = 'pointer'
      root.removeAttribute('data-input')
      rings(false)
      lastKey = ''
    })
    on('scroll', ({ target }) => {
      if (!(target instanceof Element) || target.matches(':hover')) still()
    })
    // The browser says what is under the pointer also when the page changed and the pointer did not.
    on('pointerover', ({ clientX: x, clientY: y, target }) => {
      const control = target instanceof Element ? target.closest('button, a, [role="option"], [role^="menuitem"]') : null
      if (pointer?.x === x && pointer.y === y && pointer.on !== control) still()
      pointer = { x, y, on: control }
    })
    on('pointermove', (event) => {
      if (pointer) pointer = { ...pointer, x: event.clientX, y: event.clientY }
      if (event.pointerType !== 'touch' && (event.movementX || event.movementY)) root.removeAttribute('data-still')
    })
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
