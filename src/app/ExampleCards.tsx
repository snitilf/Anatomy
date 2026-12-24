import { clsx } from 'clsx'
import { Play } from '../icons/icons'
import { Suspense, useId } from 'react'
import { useCommands } from '../commands/context'
import buttons from './buttons.module.css'
import { ChunkBoundary } from './ChunkBoundary'
import styles from './EmptyState.module.css'
import { EXAMPLES, openExample, type Example } from './examples'
import { lazyOrNothing } from './orNothing'
import { useWorkspace } from './workspaceContext'

// The outlines and the code that draw them load on their own script, right after the start screen first paints. A card still works without them.
const ExampleDrawing = lazyOrNothing(() => import('./ExampleMap').then((m) => m.ExampleDrawing))
const MapCounts = lazyOrNothing(() => import('./ExampleMap').then((m) => m.MapCounts))

/** Whether the example has a walkthrough to play. The count is in the index of examples, so the button never appears late. */
const hasWalkthrough = (example: Example) => example.walkthroughs > 0

/**
 * One example as a button. The title names it, and the description and counts are its description.
 * With `offer` it also offers its first walkthrough, as a button of its own beside the card, never inside it, and named
 * after the example so three buttons do not share one name.
 */
function ExampleCard({ example, offer }: { example: Example; offer: boolean }) {
  const { openText } = useWorkspace()
  const { context } = useCommands()
  const id = useId()
  const open = (play: boolean) => {
    void openExample(example, (fileName, text) => {
      // Only the example that loaded, and was the last one asked for, plays: a failed load or a later click asks nothing.
      if (play) context().shell.playFirstWalkthroughOf(example.boardId)
      openText(fileName, text)
    })
  }
  return (
    <>
      <button type="button" className={styles.card} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text ${id}-meta`} onClick={() => open(false)}>
        <span className={styles.preview} data-testid={`example-preview-${example.id}`} aria-hidden="true">
          <ChunkBoundary fallback={null}>
            <Suspense fallback={null}>
              <ExampleDrawing example={example} />
            </Suspense>
          </ChunkBoundary>
        </span>
        <span className={styles.cardBody}>
          <strong id={`${id}-title`}>{example.title}</strong>
          <span id={`${id}-text`}>{example.description}</span>
          <small>
            <ChunkBoundary fallback={null}>
              <Suspense fallback={null}>
                <MapCounts example={example} id={`${id}-meta`} />
              </Suspense>
            </ChunkBoundary>
          </small>
        </span>
      </button>
      {offer && (
        <button
          type="button"
          className={clsx(buttons.button, buttons.small, styles.offer)}
          aria-label={`Play the first walkthrough of ${example.title}`}
          onClick={() => open(true)}
        >
          <Play size={12} />
          Play
        </button>
      )}
    </>
  )
}

/**
 * The examples, which are clearly examples: whole cards for someone with no map yet, and small rows, with no Play, once there are
 * maps of the user's own.
 */
export function ExampleCards({ small }: { small?: boolean }) {
  return (
    <section className={clsx(styles.section, small && styles.parted)} data-small={small || undefined} aria-labelledby="examples-title">
      <h2 className={styles.sectionTitle} id="examples-title">
        Examples
      </h2>
      <ul className={styles.examples}>
        {EXAMPLES.map((example) => (
          <li key={example.id} className={styles.item} data-offer={(!small && hasWalkthrough(example)) || undefined}>
            <ExampleCard example={example} offer={!small && hasWalkthrough(example)} />
          </li>
        ))}
      </ul>
    </section>
  )
}
