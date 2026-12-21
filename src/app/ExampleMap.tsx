import { EXAMPLE_OUTLINES } from './exampleOutlines.generated'
import type { Example } from './examples'
import { MapDrawing } from './MapDrawing'

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** The map of an example, from the outline that `npm run outlines` writes from the board file. */
export function ExampleDrawing({ example, className }: { example: Example; className?: string | undefined }) {
  const outline = EXAMPLE_OUTLINES[example.fileName]
  return outline ? <MapDrawing outline={outline} className={className} /> : null
}

/** How many parts and walkthroughs the example has. */
export function MapCounts({ example, id }: { example: Example; id: string }) {
  const outline = EXAMPLE_OUTLINES[example.fileName]
  if (!outline) return null
  const parts = plural(outline[2], 'part')
  return <span id={id}>{outline[4] > 0 ? `${parts} · ${plural(outline[4], 'walkthrough')}` : parts}</span>
}
