import { clsx } from 'clsx'
import { CaretRight } from '../icons/icons'
import { useState } from 'react'
import buttons from '../app/buttons.module.css'
import { CappedList, Fold } from '../app/Fold'
import rowStyles from '../app/rows.module.css'
import { useAppStore } from '../app/store'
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
  steps: number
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
    steps: s.steps.length,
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
 * a time, the first from the start, and which one is kept in the ui store, so the panel and the Overview agree. The one that
 * plays opens, says which step it is on, and has no Start.
 */
export function WalkList({ board, onPlay, limit, large = false }: WalkListProps) {
  const ui = useUiApi()
  const stored = useUi((u) => u.walkOpen)
  const walkthrough = useAppStore((s) => s.walkthrough)
  // The Overview has no walkthrough on it.
  const overview = useUi((u) => u.view === 'overview')
  const playing = overview ? undefined : walkthrough
  // A row picked while a walkthrough plays is open only as long as that one plays: the pick kept in the store is where
  // Start was pressed, which is open again when the walkthrough closes.
  const [peek, setPeek] = useState<{ during: string; id: string | null }>()
  const entries = startEntries(board)
  if (entries.length === 0) return null
  // A walkthrough that this board does not have was picked on another board: start with the first again.
  const kept = stored === null || entries.some((e) => e.id === stored) ? stored : entries[0]?.id
  const openId = !playing ? kept : peek?.during === playing.id ? peek.id : playing.id
  const pick = (entry: StartEntry) => {
    const next = openId === entry.id ? null : entry.id
    if (playing) setPeek({ during: playing.id, id: next })
    else ui.setWalkOpen(next)
  }
  const start = (entry: StartEntry) => {
    ui.setWalkOpen(entry.id)
    onPlay(entry.id, entry.key)
  }
  const rows = entries.map((entry) => {
    const open = openId === entry.id
    return (
      <li key={entry.id} className={clsx(styles.walk, open && rowStyles.open, open && styles.on, large && styles.large)}>
        <button type="button" className={clsx(rowStyles.row, styles.name)} data-row={entry.key} aria-expanded={open} onClick={() => pick(entry)}>
          <span className={styles.title}>{entry.title}</span>
          <span className={rowStyles.meta}>{playing?.id === entry.id ? `Step ${playing.step + 1} of ${entry.steps}` : entry.meta}</span>
        </button>
        <Fold open={open} together={openId !== null} keep={playing !== undefined}>
          <div className={styles.body}>
            {entry.says && <p className={styles.says}>{entry.says}</p>}
            {/* Hidden and not removed while it plays: closing the walkthrough gives the focus back to this very button. */}
            <button
              type="button"
              hidden={playing?.id === entry.id}
              className={clsx(buttons.button, buttons.large, buttons.outline)}
              aria-label={`Start ${entry.title}`}
              onClick={() => start(entry)}
            >
              Start
              <CaretRight size={14} />
            </button>
          </div>
        </Fold>
      </li>
    )
  })
  return <CappedList rows={rows} limit={limit ?? rows.length} listProps={{ className: styles.list }} />
}
