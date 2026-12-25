import { clsx } from 'clsx'
import { useShallow } from 'zustand/react/shallow'
import { CappedList, Fold } from '../app/Fold'
import rowStyles from '../app/rows.module.css'
import { useAppDispatch, useAppStore } from '../app/store'
import type { Board } from '../board/schema'
import { plural } from '../layer/round'
import styles from './WalkList.module.css'
import { StartButton } from './StartButton'
import { startEntries } from './startEntries'

export interface WalkListProps {
  board: Board
  onPlay: (scenarioId: string) => void
  /** Cap on the rows shown (5 in the panel), with a "Show all N" for the rest. */
  limit?: number | undefined
}

/**
 * The walkthroughs of the board, as the panel lists them. A walkthrough is a row with its title and its number of steps.
 * Picking it opens it in place, around its sentence and a Start button, and Start plays it. One is open at a time, the first
 * from the start, and it stays open as the walkthrough starts and ends, so no row moves under the pointer. While it plays, the
 * place of Start says which step it is on, and a closed row says it beside its title.
 */
export function WalkList({ board, onPlay, limit }: WalkListProps) {
  const dispatch = useAppDispatch()
  const { walkOpen, playing } = useAppStore(useShallow((s) => ({ walkOpen: s.walkOpen, playing: s.walkthrough })))
  const entries = startEntries(board)
  if (entries.length === 0) return null
  // A walkthrough that a revision took away was open: start with the first again.
  const openId = walkOpen === null || entries.some((e) => e.id === walkOpen) ? walkOpen : entries[0]?.id
  const rows = entries.map((entry) => {
    const open = openId === entry.id
    const at = playing?.id === entry.id ? `Step ${playing.step + 1} of ${entry.steps}` : undefined
    return (
      <li key={entry.id} className={clsx(styles.walk, open && rowStyles.open, open && styles.on)}>
        <button
          type="button"
          className={clsx(rowStyles.row, styles.name)}
          data-row={entry.key}
          aria-expanded={open}
          onClick={() => dispatch({ type: 'walkthroughPicked', id: open ? null : entry.id })}
        >
          <span className={styles.title}>{entry.title}</span>
          <span className={rowStyles.meta}>{(!open && at) || plural(entry.steps, 'step', 'steps')}</span>
        </button>
        <Fold open={open}>
          <div className={styles.body}>
            {entry.says && <p className={styles.says}>{entry.says}</p>}
            <div className={styles.play} data-play="">
              {/* Hidden and not removed while it plays: its place stays, and closing the walkthrough gives the focus back to it. */}
              <StartButton large hidden={at !== undefined} title={entry.title} onClick={() => onPlay(entry.id)} />
              {at && <p className={styles.at}>{at}</p>}
            </div>
          </div>
        </Fold>
      </li>
    )
  })
  return <CappedList rows={rows} limit={limit ?? rows.length} listProps={{ className: styles.list }} />
}
