import { clsx } from 'clsx'
import { useContext, useMemo, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { CappedList } from '../app/Fold'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { CameraSlotContext } from '../canvas/cameraContext'
import { useCommands } from '../commands/context'
import { previewFeedback } from '../feedback/build'
import type { Layer } from '../layer/model'
import { reviewCounts } from '../notes/review'
import { StatusKey } from '../status/StatusKey'
import { StartHere } from '../overview/StartHere'
import { Group, Heading } from './bits'
import { yoursRows } from './yoursRows'
import { NotesSection } from './notes'
import { RevisionChange } from './RevisionChange'
import { spotOf, spotProps } from './spotlight'
import { useGoToStep, usePlayingStepTarget } from './walkthroughStep'
import { usePanel } from './panelContext'
import styles from './view.module.css'

/** How many of the user's own unsent items show before "Show all". */
const UNSENT_SHOWN = 3

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** A row of two lines: what waits, and then who it waits on. */
function WaitingRow({
  who,
  mine = false,
  line,
  onClick,
  spot,
  children,
}: {
  who: string
  mine?: boolean
  line: string
  onClick: () => void
  spot?: object
  children: ReactNode
}) {
  return (
    <li {...spot}>
      <button type="button" className={rowsCss.row} onClick={onClick}>
        <span className={styles.rowMain}>
          {children}
          <span className={styles.rowMeta}>
            <span className={mine ? styles.you : undefined}>{who}</span>
            {line}
          </span>
        </span>
      </button>
    </li>
  )
}

/**
 * What waits for the user: the answers, changes and notes to check in Review, and each note or mark of their own that is not
 * sent. Each is a row that goes where it is decided.
 */
function Waiting({ board, layer }: { board: Board; layer: Layer }) {
  const { choose } = usePanel()
  const ui = useUiApi()
  const goToStep = useGoToStep()
  const camera = useContext(CameraSlotContext)
  const changes = useAppStore((s) => s.changes)
  const counts = useMemo(() => reviewCounts(board, layer, changes), [board, layer, changes])
  const unsent = useMemo(() => {
    const skipped = new Map(previewFeedback(board, layer, camera.get()?.scene()).skipped.map((s) => [s.id, s.reason]))
    return yoursRows(board, layer, skipped).filter((r) => r.state === 'unsent')
  }, [board, layer, camera])
  const review = () => ui.setTab('review')
  const toCheck = counts.relinking + counts.outdated
  const rows: ReactNode[] = []
  if (counts.answers > 0)
    rows.push(
      <WaitingRow key="answers" who="Agent" line=" · in Review" onClick={review}>
        <span className={styles.rowTitle}>{plural(counts.answers, 'answer', 'answers')}</span>
      </WaitingRow>,
    )
  if (counts.changes > 0)
    rows.push(
      <WaitingRow key="changes" who="Agent" line=" · in Review" onClick={review}>
        <span className={styles.rowTitle}>{plural(counts.changes, 'change', 'changes')} in this revision</span>
      </WaitingRow>,
    )
  if (toCheck > 0)
    rows.push(
      <WaitingRow key="check" who="You" mine line=" · in Review" onClick={review}>
        <span className={styles.rowTitle}>{plural(toCheck, 'note', 'notes')} to check</span>
      </WaitingRow>,
    )
  const lead = rows.length
  for (const row of unsent)
    rows.push(
      <WaitingRow
        key={row.key}
        who="You"
        mine
        line={` · Not sent · ${row.where}`}
        spot={spotProps(spotOf(row.select))}
        onClick={() => (row.step ? goToStep(row.step, choose) : choose(row.select))}
      >
        <span className={clsx(styles.rowTitle, styles.twoLines)}>{row.text}</span>
      </WaitingRow>,
    )
  return (
    <Group name="waiting" title="Waiting for you">
      {rows.length === 0 ? (
        <p className={styles.nothing}>Nothing is waiting for you.</p>
      ) : (
        <CappedList limit={lead + UNSENT_SHOWN} listProps={{ className: styles.rows }} rows={rows} />
      )}
    </Group>
  )
}

function Walkthroughs({ board }: { board: Board }) {
  const { context } = useCommands()
  const count = board.scenarios.length
  if (count === 0) return null
  return (
    <Group name="start-here" title="Walkthroughs" count={count}>
      <StartHere board={board} limit={5} onPlay={(id) => context().shell.playWalkthrough(id)} />
    </Group>
  )
}

/**
 * What the sidebar shows with nothing selected: what waits for the user, the walkthroughs, and the notes on the whole board.
 * The name of the board is in the bar, so its heading stays for screen readers and for focus. The Overview page shows
 * the rest itself, so beside it the sidebar keeps only what the page cannot show or edit.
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
      {step && <NotesSection target={step} />}
      <RevisionChange target={{ type: 'board' }} />
      {layer && <Waiting board={board} layer={layer} />}
      <Walkthroughs board={board} />
      <NotesSection target={{ type: 'board' }} />
    </div>
  )
}

function OverviewBoardView({ board, layer }: { board: Board; layer: Layer | undefined }) {
  const boardNotes = layer?.notes.some((n) => n.target.type === 'board') ?? false
  // The Overview draws the glyph of each item of the user, and this is the only key to them there.
  const hasItems = layer ? yoursRows(board, layer, new Map()).length > 0 : false
  return (
    <div className={styles.view}>
      {/* The page beside the sidebar shows the title. The heading stays for screen readers and for focus, which the drawer moves to it. */}
      <div className="sr-only">
        <Heading>{board.title}</Heading>
      </div>
      <RevisionChange target={{ type: 'board' }} />
      <NotesSection target={{ type: 'board' }} />
      {!boardNotes && <p className={styles.empty}>Select a row to see it here.</p>}
      {hasItems && (
        <div className={styles.foot}>
          <StatusKey />
        </div>
      )}
    </div>
  )
}
