import { clsx } from 'clsx'
import { useEffect, useRef } from 'react'
import { BoardProblem } from '../app/RevisionBanner'
import rowStyles from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { GoalView, OpenView, RefsView, ScopeView, WalksView } from './Views'
import styles from './Overview.module.css'
import { OVERVIEW_VIEWS, viewCounts } from './lists'

/**
 * The Overview of a board: a list of views at the left and the chosen view beside it. Only one view shows at a time, and a view
 * that is longer than the window scrolls inside its own column. Under 900px the list is a row above the view.
 */
export function OverviewPage() {
  const board = useAppStore((s) => s.board)
  const ui = useUiApi()
  const view = useUi((u) => u.overviewView)
  const about = useUi((u) => u.overviewAbout)
  const column = useRef<HTMLDivElement>(null)
  // A link elsewhere asked for one entry of this view: it scrolls there and focuses its name, once.
  useEffect(() => {
    if (about === undefined) return
    const name = column.current?.querySelector<HTMLElement>(`[data-about-link="${CSS.escape(about)}"]`)
    if (name) {
      name.scrollIntoView({ block: 'start' })
      name.focus({ preventScroll: true })
    }
    ui.takeAbout()
  }, [about, view, ui])
  if (!board) return null
  const counts = viewCounts(board)
  return (
    <div className={styles.page} data-testid="overview" role="region" aria-label="Overview" tabIndex={-1} data-overview-page="">
      <div className={styles.frame} data-view={view}>
        <nav className={styles.list} aria-label="Overview">
          {OVERVIEW_VIEWS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={clsx(rowStyles.row, rowStyles.nav, styles.item)}
              data-overview-view={id}
              aria-current={id === view ? 'page' : undefined}
              onClick={() => ui.showOverview(id)}
            >
              <span>{label}</span>
              {counts[id] !== undefined && <span className={rowStyles.meta}>{counts[id]}</span>}
            </button>
          ))}
        </nav>
        <div ref={column} className={styles.view} data-overview-column="">
          <BoardProblem className={styles.problem} />
          {view === 'goal' && <GoalView board={board} />}
          {view === 'scope' && <ScopeView board={board} />}
          {view === 'walks' && <WalksView board={board} />}
          {view === 'open' && <OpenView board={board} />}
          {view === 'refs' && <RefsView board={board} />}
        </div>
        {view === 'goal' && <div className={styles.map} data-overview-map="" />}
      </div>
    </div>
  )
}
