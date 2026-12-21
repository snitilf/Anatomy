import { clsx } from 'clsx'
import { ChevronRight } from 'lucide-react'
import buttons from '../app/buttons.module.css'
import { CappedList, Fold } from '../app/Fold'
import rowStyles from '../app/rows.module.css'
import { useUi, useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { plural } from '../layer/round'
import styles from './WalkList.module.css'

/** A walkthrough of the list. */
interface StartEntry {
  key: string
  /** The scenario id. */
  id: string
  title: string
  /** "5 steps". */
  meta: string
  /** What it is about, in one sentence. */
  says: string
}

/** The first sentence of a text. */
function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const end = /[.!?](?=\s+[\p{Lu}\p{N}"'(])/u.exec(flat)
  return end ? flat.slice(0, end.index + 1) : flat
}

function startEntries(board: Board): StartEntry[] {
  return board.scenarios.map((s): StartEntry => ({
    key: `walk:${s.id}`,
    id: s.id,
    title: s.title,
    meta: plural(s.steps.length, 'step', 'steps'),
    says: firstSentence(s.summary ?? s.steps[0]?.caption ?? ''),
  }))
}

export interface WalkListProps {
  board: Board
  onPlay: (scenarioId: string, rowKey: string) => void
  /** Cap on the rows shown (5 in the panel), with a "Show all N" for the rest. */
  limit?: number | undefined
  /** The Overview: a larger title and sentence. */
  large?: boolean | undefined
}

/**
 * The walkthroughs of the board, one list for the panel and the Overview. A walkthrough is a row with its title and its
 * number of steps. Picking it opens it in place, around its sentence and a Start button, and Start plays it. One is open at
 * a time, the first from the start, and which one is kept in the ui store, so the panel and the Overview agree.
 */
export function WalkList({ board, onPlay, limit, large = false }: WalkListProps) {
  const ui = useUiApi()
  const stored = useUi((u) => u.walkOpen)
  const entries = startEntries(board)
  if (entries.length === 0) return null
  // A walkthrough that this board does not have was picked on another board: start with the first again.
  const openId = stored === null || entries.some((e) => e.id === stored) ? stored : entries[0]?.id
  const pick = (entry: StartEntry) => ui.setWalkOpen(openId === entry.id ? null : entry.id)
  const rows = entries.map((entry) => {
    const open = openId === entry.id
    return (
      <li key={entry.id} className={clsx(styles.walk, open && rowStyles.open, open && styles.on, large && styles.large)}>
        <button type="button" className={clsx(rowStyles.row, styles.name)} data-row={entry.key} aria-expanded={open} onClick={() => pick(entry)}>
          <span className={styles.title}>{entry.title}</span>
          <span className={rowStyles.meta}>{entry.meta}</span>
        </button>
        <Fold open={open} together={openId !== null}>
          <div className={styles.body}>
            {entry.says && <p className={styles.says}>{entry.says}</p>}
            <button
              type="button"
              className={clsx(buttons.button, buttons.large, buttons.outline)}
              aria-label={`Start ${entry.title}`}
              onClick={() => onPlay(entry.id, entry.key)}
            >
              Start
              <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </Fold>
      </li>
    )
  })
  return <CappedList rows={rows} limit={limit ?? rows.length} listProps={{ className: styles.list }} />
}
