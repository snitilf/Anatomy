/** What the pointer does on the map. Each one is set up in the canvas: panning, wheel and pinch zoom, dragging a card, and a click on one. */
export const GESTURES: readonly { label: string; hint: (mac: boolean) => string }[] = [
  { label: 'Pan the map', hint: () => 'Drag the background, hold Space and drag, or swipe with two fingers' },
  { label: 'Zoom', hint: (mac) => `Pinch, turn the mouse wheel, or hold ${mac ? '⌘' : 'Ctrl'} and scroll` },
  { label: 'Move a card', hint: () => 'Drag it' },
  { label: 'Open a part', hint: () => 'Click a card' },
]
