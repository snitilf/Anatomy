/** What the pointer does on the map. Each one is set up in the canvas: panning, wheel and pinch zoom, dragging a card, and a click on one. */
export const GESTURES: readonly { label: string; hint: string }[] = [
  { label: 'Pan the map', hint: 'Drag the background, or hold Space and drag' },
  { label: 'Zoom', hint: 'Scroll or pinch' },
  { label: 'Move a card', hint: 'Drag it' },
  { label: 'Open a part', hint: 'Click a card' },
]
