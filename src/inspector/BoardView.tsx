import { clsx } from 'clsx'
import { useContext, useMemo, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { CappedList, Excerpt } from '../app/Fold'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { CameraSlotContext } from '../canvas/cameraContext'
import { useCommands } from '../commands/context'
import { previewFeedback } from '../feedback/build'
import type { Layer } from '../layer/model'
import { roundCounts, roundLine } from '../layer/round'
import { WalkList } from '../scenarios/WalkList'
import { Group, Heading } from './bits'
import { yoursRows, type YoursRow } from './yoursRows'
import { NotesSection } from './notes'
import { RevisionChange } from './RevisionChange'
import { spotOf, spotProps } from './spotlight'
import { useGoToStep, usePlayingStepTarget } from './walkthroughStep'
import { usePanel } from './panelContext'
import styles from './view.module.css'

/** How many of the user's own items of a kind show before "Show all". */
const YOURS_SHOWN = 3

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
  line?: string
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

/** A row for each of the user's own items, which goes to where the item is. `state` is a word beside "You", when the title of the list does not say it. */
function useYoursRow() {
  const { choose } = usePanel()
  const goToStep = useGoToStep()
  return (row: YoursRow, state?: string) => (
    <WaitingRow
      key={row.key}
      who="You"
      mine
      // A drawing with no words is named by its kind, which its line would only say again.
      line={[state, row.where === row.text ? undefined : row.where].map((word) => (word === undefined ? '' : ` · ${word}`)).join('')}
      spot={spotProps(spotOf(row.select))}
      onClick={() => (row.step ? goToStep(row.step, choose) : choose(row.select))}
    >
      <span className={clsx(styles.rowTitle, styles.twoLines)}>{row.text}</span>
    </WaitingRow>
  )
}

/**
 * What waits for the user: one row into Review for all that is decided there, and each note or mark of their own that is not
 * sent. Then what waits for the agent: each item that is sent and has no answer. A note on the whole board is in Notes below,
 * which says its state, so neither list repeats it. A section with nothing in it is not drawn.
 */
function Waiting({ board, layer }: { board: Board; layer: Layer }) {
  const ui = useUiApi()
  const camera = useContext(CameraSlotContext)
  const changes = useAppStore((s) => s.changes)
  const yoursRow = useYoursRow()
  const line = useMemo(() => roundLine(roundCounts(board, layer, changes)), [board, layer, changes])
  const yours = useMemo(() => {
    const leftOut = new Set(previewFeedback(board, layer, camera.get()?.scene()).skipped.map((s) => s.id))
    const onBoard = new Set(layer.notes.filter((n) => n.target.type === 'board').map((n) => n.id))
    return yoursRows(board, layer, leftOut).filter((r) => !onBoard.has(r.key))
  }, [board, layer, camera])
  const unsent = yours.filter((r) => r.state === 'unsent')
  const sent = yours.filter((r) => r.state === 'sent')
  const rows: ReactNode[] = []
  if (line !== undefined)
    rows.push(
      <WaitingRow key="review" who="Agent" onClick={() => ui.setTab('review')}>
        <span className={clsx(styles.rowTitle, styles.twoLines)}>{line}</span>
      </WaitingRow>,
    )
  const lead = rows.length
  rows.push(...unsent.map((r) => yoursRow(r, 'Not sent')))
  return (
    <>
      {rows.length > 0 && (
        <Group name="waiting" title="Waiting for you">
          <CappedList limit={lead + YOURS_SHOWN} listProps={{ className: styles.rows }} rows={rows} />
        </Group>
      )}
      {sent.length > 0 && (
        <Group name="sent" title="Waiting for agent" count={sent.length}>
          <CappedList limit={YOURS_SHOWN} listProps={{ className: styles.rows }} rows={sent.map((r) => yoursRow(r))} />
        </Group>
      )}
    </>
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
 * The sidebar with nothing selected: the goal, what waits for the user and for the agent, the walkthroughs, and the notes on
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
