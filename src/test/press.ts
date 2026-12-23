import { fireEvent } from '@testing-library/react'

/** A full mouse press, as a person makes it. Base UI opens its menus on the press, not on the click. */
export function press(element: Element) {
  fireEvent.pointerDown(element, { button: 0, pointerType: 'mouse' })
  fireEvent.mouseDown(element, { button: 0 })
  fireEvent.pointerUp(element, { button: 0, pointerType: 'mouse' })
  fireEvent.mouseUp(element, { button: 0 })
  fireEvent.click(element, { button: 0 })
}

/** A mouse event that a card can be dragged by: d3-drag reads `view` from it, and jsdom only accepts its own window there, so it is set afterwards. */
export function mouse(type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
  Object.defineProperty(event, 'view', { value: window })
  return event
}
