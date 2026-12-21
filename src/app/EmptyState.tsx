import { clsx } from 'clsx'
import { Copy, Play } from 'lucide-react'
import { lazy, Suspense, useId, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useCommand, useCommands } from '../commands/context'
import buttons from './buttons.module.css'
import { ChunkBoundary } from './ChunkBoundary'
import { copyText } from './clipboard'
import styles from './EmptyState.module.css'
import { EXAMPLES, openExample, type Example } from './examples'
import { wayFromLocalhost } from './localhost'
import { bridgeToken } from '../workspace/bridge'
import { lostMessage, GONE_HINT, UNREADABLE_HINT } from '../workspace/recent'
import { RecentFolderList } from './RecentFolderList'
import { SavedBoardList } from './SavedBoards'
import { WatchBadge } from './WatchBadge'
import { useMapPreviews } from './useMapPreviews'
import { useWorkspace } from './workspaceContext'

// The outlines and the code that draw them load on their own script, right after the start screen first paints. A card still works without them.
const ExampleDrawing = lazy(() => import('./ExampleMap').then((m) => ({ default: m.ExampleDrawing })))
const MapCounts = lazy(() => import('./ExampleMap').then((m) => ({ default: m.MapCounts })))

/** Whether the example has a walkthrough to play. The count is in the index of examples, so the button never appears late. */
const hasWalkthrough = (example: Example) => example.walkthroughs > 0

/** The command of a project, with a button that copies it. */
function Command() {
  const copy = () => void copyText('anatomy').then((ok) => (ok ? toast('Command copied') : toast.error('Could not copy the command')))
  return (
    <div className={styles.command}>
      <code className={styles.path}>anatomy</code>
      <button type="button" className={clsx(buttons.button, buttons.small, buttons.quiet)} aria-label="Copy command" onClick={copy}>
        <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
        Copy
      </button>
    </div>
  )
}

/**
 * The first line, an optional second line, and the actions, which depend on the folder of the page. A project is opened by the
 * `anatomy` command and never from here, so a page with no folder says how.
 */
function Lead() {
  const { folder, stopped } = useWorkspace()
  const onward = wayFromLocalhost()
  const copyPrompt = useCommand('copy.prompt')
  const howTo = useCommand('howto')
  const primary = clsx(buttons.button, buttons.primary, buttons.large)
  const secondary = clsx(buttons.button, buttons.large)

  if (folder?.state === 'missing') {
    return (
      <header className={styles.lead}>
        <h1 className={styles.title}>{folder.name} has no board yet.</h1>
        <p className={styles.hint}>Copy the prompt for your agent. The map opens here when it writes the board.</p>
        <WatchBadge className={styles.watching} />
        <div className={styles.actions}>
          <button type="button" className={primary} onClick={copyPrompt.run}>
            Copy prompt
          </button>
          <button type="button" className={secondary} onClick={howTo.run}>
            How to make a board
          </button>
        </div>
      </header>
    )
  }
  if (folder?.state === 'gone') {
    return (
      <header className={styles.lead}>
        <h1 className={styles.title}>{lostMessage(folder.path, folder.unreadable)}</h1>
        <p className={styles.hint}>{folder.unreadable ? UNREADABLE_HINT : GONE_HINT}</p>
      </header>
    )
  }
  if (!folder && onward !== undefined) {
    return (
      <header className={styles.lead}>
        <h1 className={styles.title}>The address localhost keeps its own work.</h1>
        <p className={styles.hint}>Open or download it under Recent. Your projects open at 127.0.0.1.</p>
        <div className={styles.actions}>
          <a className={primary} href={onward}>
            Go to 127.0.0.1
          </a>
        </div>
      </header>
    )
  }
  // The server of a page with a bridge is the one that the command started.
  if (!folder && !stopped && bridgeToken() !== undefined) {
    return (
      <header className={styles.lead}>
        <h1 className={styles.title}>Anatomy is running.</h1>
        <p className={styles.hint}>To open your project here, run this again in its folder.</p>
        <Command />
      </header>
    )
  }
  return (
    <header className={styles.lead}>
      <h1 className={styles.title}>Open a project folder to see its anatomy.</h1>
      <p className={styles.hint}>
        {bridgeToken() === undefined ? 'Install Anatomy on your computer, then run ' : 'Run '}
        <code className={styles.path}>anatomy</code> in the project folder.
      </p>
      {/* A folder whose board could not be read is still watched, so a fixed board opens on its own. */}
      {folder?.state === 'open' && <WatchBadge className={styles.watching} />}
    </header>
  )
}

interface Step {
  title: string
  body: ReactNode
}

/** What to do with your own agent. */
function Steps() {
  const steps: readonly Step[] = [
    { title: 'Run anatomy', body: 'In the project folder. If it already has a board, the map opens right away.' },
    {
      title: 'Copy the prompt',
      body: (
        <>
          Click Copy prompt. It also adds the agent files to <code className={styles.path}>.anatomy/</code>.
        </>
      ),
    },
    {
      title: 'Give it to your agent',
      body: (
        <>
          It writes <code className={styles.path}>.anatomy/board.json</code>, and the map opens here.
        </>
      ),
    },
  ]
  return (
    <section className={clsx(styles.section, styles.steps)} aria-labelledby="steps-title">
      <h2 className={styles.sectionTitle} id="steps-title">
        With your own agent
      </h2>
      <ol className={styles.stepList} data-testid="start-steps">
        {steps.map((step, i) => (
          <li key={step.title} className={styles.step}>
            <span aria-hidden="true">{i + 1}</span>
            <span>
              <span>{step.title}</span>
              <span>{step.body}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

/**
 * One example as a button. The title names it, and the description and counts are its description.
 * An example with a walkthrough also offers its first, as a button of its own beside the card, never inside it, drawn at
 * the end of the card's counts row, and named after the example so three buttons do not share one name.
 */
function ExampleCard({ example, offer = false }: { example: Example; offer?: boolean }) {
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
  const card = (
    <button type="button" className={styles.card} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text ${id}-meta`} onClick={() => open(false)}>
      <span className={styles.preview} data-testid={`example-preview-${example.id}`} aria-hidden="true">
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <ExampleDrawing example={example} className={styles.map} />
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
  )
  if (!offer) return card
  return (
    <>
      {card}
      <button
        type="button"
        className={clsx(buttons.button, buttons.small, styles.offer)}
        aria-label={`Play the first walkthrough of ${example.title}`}
        onClick={() => open(true)}
      >
        <Play size={12} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
        Play
      </button>
    </>
  )
}

export function EmptyState() {
  const { saved, unavailable, folder, recentFolders } = useWorkspace()
  // The pictures of the maps start to load here. The page of maps draws them; until then the count is all that shows.
  const previews = useMapPreviews()
  return (
    <div className={styles.empty} data-map-previews={previews.size}>
      <div className={styles.column}>
        <Lead />
        {unavailable && (
          <p className={styles.problem} role="status">
            This browser blocks storage here, so nothing is saved. Download a copy to keep your work.
          </p>
        )}
        {recentFolders.length > 0 && (
          <section className={clsx(styles.section, styles.recent)} aria-labelledby="recent-folders-title">
            <h2 className={styles.sectionTitle} id="recent-folders-title">
              Recent folders
            </h2>
            <RecentFolderList />
          </section>
        )}
        {saved.length > 0 && (
          <section className={clsx(styles.section, styles.recent)} aria-labelledby="recent-title">
            <h2 className={styles.sectionTitle} id="recent-title">
              Recent
            </h2>
            <SavedBoardList />
          </section>
        )}
        <section className={styles.section} aria-labelledby="examples-title">
          <h2 className={styles.sectionTitle} id="examples-title">
            Examples
          </h2>
          <ul className={styles.examples}>
            {EXAMPLES.map((example) => (
              <li key={example.id} className={styles.item} data-offer={hasWalkthrough(example) || undefined}>
                <ExampleCard example={example} offer={hasWalkthrough(example)} />
              </li>
            ))}
          </ul>
        </section>
        {/* A folder open without a board has its own steps above: copy the prompt, and the map opens here. */}
        {folder?.state !== 'missing' && <Steps />}
      </div>
    </div>
  )
}
