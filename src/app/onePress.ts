const CONTROL = 'button, a'
/** The panel, and the things on the map that it can cover or move away. */
const PLACE = '#sidebar, .react-flow__node, .react-flow__edge, [data-label], [data-mark]'
const placeOf = ({ target }: MouseEvent) => (target instanceof Element ? target.closest(PLACE) : null)
const pressedOf = ({ target }: MouseEvent) => (target instanceof Element ? (target.closest(CONTROL) ?? target) : undefined)

/**
 * One press does one thing. A press may move what is under the pointer: an answer that is settled leaves its list, Start gives
 * way to the map, a list that opens pushes its button down, and the panel slides over the map. The rest of a double click then does nothing to what came up
 * under a pointer that has not moved. No time is measured here: the browser counts the presses of a double click (`detail`), so
 * a press after the pointer moved, and every key, counts at once.
 */
export function listenForOnePress() {
  let first: Element | undefined
  let place: Element | null = null
  const isRest = (event: MouseEvent) =>
    event.detail > 1 && first !== undefined && (placeOf(event) !== place || (first.matches(CONTROL) ? pressedOf(event) !== first : !first.isConnected))
  // The press would take the focus from the thing the focus was handed to, or select a word.
  const down = (event: MouseEvent) => {
    if (isRest(event)) event.preventDefault()
  }
  const click = (event: MouseEvent) => {
    if (isRest(event)) {
      event.preventDefault()
      event.stopPropagation()
    } else {
      first = pressedOf(event)
      place = placeOf(event)
    }
  }
  window.addEventListener('mousedown', down, true)
  window.addEventListener('click', click, true)
}
