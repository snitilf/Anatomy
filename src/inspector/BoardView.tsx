import { clsx } from 'clsx'
import { useShallow } from 'zustand/react/shallow'
import { Excerpt } from '../app/Fold'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { useCommands } from '../commands/context'
import type { Layer } from '../layer/model'
import { roundCounts, roundLine } from '../layer/round'
import { WalkList } from '../scenarios/WalkList'
import { Group, Heading } from './bits'
import { NotesSection } from './notes'
import { RevisionChange } from './RevisionChange'
import { usePlayingStepTarget } from './walkthroughStep'
import styles from './view.module.css'

/** What the agent sent that waits for the user, as one row that leads to the page of the notes, which lists it. */
function Waiting({ board, layer }: { board: Board; layer: Layer }) {
  const ui = useUiApi()
  const changes = useAppStore((s) => s.changes)
  const line = roundLine(roundCounts(board, layer, changes))
  if (line === undefined) return null
  return (
    <Group name="waiting" title="Waiting for you">
      <ul className={styles.rows}>
        <li>
          <button type="button" className={rowsCss.row} onClick={() => ui.setTab('notes')}>
            <span className={styles.rowMain}>
              <span className={clsx(styles.rowTitle, styles.twoLines)}>{line}</span>
            </span>
          </button>
        </li>
      </ul>
    </Group>
  )
}

function Walkthroughs({ board }: { board: Board }) {
  const { context } = useCommands()
  const count = board.scenarios.length
  if (count === 0) return null
  return (
    <Group name="start-here" title="Walkthroughs" count={count}>
      <WalkList board={board} limit={5} onPlay={(id) => context().shell.playWalkthrough(id)} />
    </Group>
  )
}

/**
 * The sidebar with nothing selected: the goal, what the agent sent that waits for the user, the walkthroughs, and the notes on
 * the whole board. The heading is for screen readers and focus, and beside the Overview only what that page lacks stays.
 */
export function BoardView({ board }: { board: Board }) {
  const { layer } = useAppStore(useShallow((s) => ({ layer: s.layer })))
  const overview = useUi((u) => u.view === 'overview')
  const step = usePlayingStepTarget()
  if (overview) return <OverviewBoardView board={board} layer={layer} />
  return (
    <div className={styles.view}>
      <div className="sr-only">
        <Heading>{board.title}</Heading>
      </div>
      <Excerpt lines={3}>
        <p className={styles.lead} dir="auto">
          {board.goal}
        </p>
      </Excerpt>
      <RevisionChange target={{ type: 'board' }} />
      {layer && <Waiting board={board} layer={layer} />}
      <Walkthroughs board={board} />
      {/* Under the list, so a step with notes moves no row of it. */}
      {step && <NotesSection target={step} />}
      <NotesSection target={{ type: 'board' }} />
    </div>
  )
}

function OverviewBoardView({ board, layer }: { board: Board; layer: Layer | undefined }) {
  const boardNotes = layer?.notes.some((n) => n.target.type === 'board') ?? false
  return (
    <div className={styles.view}>
      {/* The page beside the sidebar shows the title. The heading stays for screen readers and for focus, which the drawer moves to it. */}
      <div className="sr-only">
        <Heading>{board.title}</Heading>
      </div>
      <RevisionChange target={{ type: 'board' }} />
      <NotesSection target={{ type: 'board' }} />
      {!boardNotes && <p className={styles.empty}>Notes on the whole board show here.</p>}
    </div>
  )
}
