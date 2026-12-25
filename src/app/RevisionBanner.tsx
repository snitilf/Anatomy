import { clsx } from 'clsx'
import { ClockCounterClockwise, WarningCircle } from '../icons/icons'
import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { loadRevisionFields } from '../inspector/loadRevisionFields'
import { roundCounts, roundLine } from '../layer/round'
import buttons from './buttons.module.css'
import { CopyForAgent } from './CopyForAgent'
import { leaveNotice } from './noticeFocus'
import { problemCount, problemsForAgent, sameRevisionForAgent } from './problemsText'
import styles from './RevisionBanner.module.css'
import { useAppDispatch, useAppStore } from './store'
import { useSidebarShown, useUi, useUiApi } from './ui'
import { showView } from './viewActions'
import type { BoardProblemNotice } from './state'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

interface Why {
  text: string
  /** The first problem, in the words of the check. */
  detail?: string
  forAgent?: (folder: string | undefined) => string
}

/**
 * One sentence for why the latest file was not opened, and what the agent needs to put it right. An older file has nothing for the
 * agent: it mostly comes from another branch or a copy, and a higher number would pass it off as the newest.
 */
function problemWords(problem: BoardProblemNotice, open: number): Why {
  if (problem.kind === 'invalid') {
    const { fileName, errors, omitted } = problem
    const [first] = errors
    return {
      text: `Not opened: board.json has ${plural(problemCount(errors, omitted), 'problem')}.`,
      ...(first ? { detail: first.path ? `${first.path}: ${first.message}` : first.message } : {}),
      forAgent: (folder) => problemsForAgent({ fileName, errors, omitted, folder }),
    }
  }
  if (problem.found === open)
    return {
      text: `Not opened: board.json changed, but is still revision ${open}.`,
      forAgent: (folder) => sameRevisionForAgent({ fileName: problem.fileName, folder, revision: open }),
    }
  return { text: `Not opened: board.json is revision ${problem.found}, and revision ${open} is open.` }
}

/**
 * The quiet notice for a board.json that could not be opened, which left the open board as it was. On the map it floats with the
 * other notices. The Overview shows it in its own page, above the title, so it never covers the title or the goal.
 */
export function BoardProblem({ className }: { className?: string | undefined }) {
  const dispatch = useAppDispatch()
  const { board, problem } = useAppStore(useShallow((s) => ({ board: s.board, problem: s.boardProblem })))
  if (!board || !problem) return null
  const why = problemWords(problem, board.revision)
  return (
    <section className={clsx(styles.banner, className)} role="status" aria-label="Board file problem" data-notice="">
      <WarningCircle className={styles.icon} size={14} />
      <div className={styles.text}>
        <p className={styles.line}>{why.text}</p>
        {why.detail && <code className={styles.detail}>{why.detail}</code>}
      </div>
      <div className={styles.actions}>
        {why.forAgent && <CopyForAgent text={why.forAgent} />}
        <button
          type="button"
          className={clsx(buttons.button, buttons.quiet, buttons.small)}
          onClick={(event) => {
            leaveNotice(event.currentTarget)
            dispatch({ type: 'boardProblem', problem: undefined })
          }}
        >
          Dismiss
        </button>
      </div>
    </section>
  )
}

/**
 * What the agent's latest file did, kept at the top of the map until the user acts: the revision that arrived, with a way
 * into the notes, or a file that could not be opened. The Overview says the first under Waiting for you and shows the second in its own
 * page, so neither floats over it. Notes says the first too, so opening it takes the banner away.
 */
export function RevisionBanner() {
  const dispatch = useAppDispatch()
  const ui = useUiApi()
  const onMap = useUi((u) => u.view) === 'map'
  const shown = useSidebarShown()
  const reading = useUi((u) => u.tab === 'notes') && shown
  const {
    board,
    notice,
    line: words,
  } = useAppStore(useShallow((s) => ({ board: s.board, notice: s.revisionNotice, line: roundLine(roundCounts(s.board, s.layer, s.changes)) })))
  // Notes opens with the same things, so the banner would repeat it.
  const repeated = reading && notice !== undefined
  useEffect(() => {
    if (repeated) dispatch({ type: 'revisionNoticeDismissed' })
  }, [repeated, notice, dispatch])
  // The first changed part the user opens then has its words ready.
  useEffect(() => {
    if (notice) void loadRevisionFields()
  }, [notice])
  if (!board) return null
  const line = onMap && notice && !repeated ? words : undefined
  return (
    <>
      {line && notice && (
        <section className={styles.banner} role="status" aria-label="Revision update" data-notice="revision">
          <ClockCounterClockwise className={styles.icon} size={14} />
          <p className={styles.text}>{line}</p>
          <div className={styles.actions}>
            <button
              type="button"
              className={clsx(buttons.button, buttons.small)}
              onClick={() => {
                showView(ui, board.id, 'map')
                ui.setSidebarOpen(true)
                ui.setTab('notes')
                dispatch({ type: 'revisionNoticeDismissed' })
              }}
            >
              Open notes
            </button>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, buttons.small)}
              onClick={(event) => {
                leaveNotice(event.currentTarget)
                dispatch({ type: 'revisionNoticeDismissed' })
              }}
            >
              Dismiss
            </button>
          </div>
        </section>
      )}
      {onMap && <BoardProblem />}
    </>
  )
}
