import { clsx } from 'clsx'
import { Play } from 'lucide-react'
import { lazy, Suspense, useId, type ReactNode } from 'react'
import { useCommand, useCommands } from '../commands/context'
import buttons from './buttons.module.css'
import { ChunkBoundary } from './ChunkBoundary'
import styles from './EmptyState.module.css'
import { EXAMPLES, openExample, type Example } from './examples'
import { lostMessage, GONE_HINT, UNREADABLE_HINT } from '../workspace/recent'
import { RecentFolderList } from './RecentFolderList'
import { SavedBoardList } from './SavedBoards'
import { WatchBadge } from './WatchBadge'
import { useWorkspace } from './workspaceContext'

// The outlines and the code that draw them load on their own script, right after the start screen first paints. A card still works without them.
const MapPreview = lazy(() => import('./ExamplePreview').then((m) => ({ default: m.MapPreview })))
const MapCounts = lazy(() => import('./ExamplePreview').then((m) => ({ default: m.MapCounts })))

/** Whether the example has a walkthrough to play. The count is in the index of examples, so the button never appears late. */
const hasWalkthrough = (example: Example) => example.walkthroughs > 0

/** The first line, an optional second line, and the actions, which depend on the folder and the browser. */
function Lead() {
  const { folder, canOpenFolder, openFolder, reopenFolder } = useWorkspace()
  const openFile = useCommand('open.file')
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
        <h1 className={styles.title}>{lostMessage(folder.name, folder.path, folder.unreadable)}</h1>
        <p className={styles.hint}>{folder.unreadable ? UNREADABLE_HINT : GONE_HINT}</p>
        <div className={styles.actions}>
          {canOpenFolder && (
            <button type="button" className={primary} onClick={openFolder}>
              Open folder
            </button>
          )}
          <button type="button" className={canOpenFolder ? secondary : primary} onClick={openFile.run}>
            Open file
          </button>
        </div>
      </header>
    )
  }
  const fileButton = (main: boolean) => (
    <button type="button" className={main ? primary : secondary} onClick={openFile.run}>
      Open file
    </button>
  )
  return (
    <header className={styles.lead}>
      <h1 className={styles.title}>Open a project folder to see its anatomy.</h1>
      {!canOpenFolder && <p className={styles.hint}>To open a folder here, run Anatomy on your computer.</p>}
      {/* A folder whose board could not be read is still watched, so a fixed board opens on its own. */}
      {folder?.state === 'open' && <WatchBadge className={styles.watching} />}
      <div className={styles.actions}>
        {canOpenFolder && folder?.state === 'reopen' && (
          <>
            <button type="button" className={primary} onClick={reopenFolder}>
              Reopen {folder.name}
            </button>
            <button type="button" className={secondary} onClick={openFolder}>
              Open another folder
            </button>
          </>
        )}
        {canOpenFolder && folder?.state !== 'reopen' && (
          <button type="button" className={primary} onClick={openFolder}>
            Open folder
          </button>
        )}
        {fileButton(!canOpenFolder)}
      </div>
    </header>
  )
}

interface Step {
  title: string
  body: ReactNode
}

/** What to do with your own agent. The prompt lives in the how-to dialog everywhere, and only a page that can open folders watches one. */
function Steps() {
  const { canOpenFolder } = useWorkspace()
  const howTo = useCommand('howto')
  const steps: readonly Step[] = canOpenFolder
    ? [
        { title: 'Open the project folder', body: 'If it already has a board, the map opens right away.' },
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
    : [
        { title: 'Copy the prompt', body: `Open Settings, then ${howTo.label}.` },
        { title: 'Give it to your agent', body: 'Save the JSON it writes as a file.' },
        { title: 'Open that file', body: 'The map opens here. Explore it, mark it up, and send questions back.' },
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
      openText(fileName, text, 'example')
    })
  }
  const card = (
    <button type="button" className={styles.card} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text ${id}-meta`} onClick={() => open(false)}>
      <span className={styles.preview} data-testid={`example-preview-${example.id}`} aria-hidden="true">
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <MapPreview example={example} className={styles.map} />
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
  return (
    <div className={styles.empty}>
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
