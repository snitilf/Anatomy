/** What the pointer does on the map. Each one is set up in the canvas: panning, wheel and pinch zoom, dragging a card, and a click on one. */
export const GESTURES: readonly { label: string; hint: string }[] = [
  { label: 'Move the map', hint: 'Drag the background, or anywhere with Space held' },
  { label: 'Move the map sideways', hint: 'Shift and scroll' },
  { label: 'Zoom', hint: 'Scroll or pinch' },
  { label: 'Move a part', hint: 'Drag it' },
  { label: 'Open a part', hint: 'Click it' },
]
