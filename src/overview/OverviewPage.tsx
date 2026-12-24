import { clsx } from 'clsx'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { EASE_OUT } from '../app/curves'
import { lastInputWasKeyboard } from '../app/inputMode'
import { DUR } from '../app/motion'
import { BoardProblem } from '../app/RevisionBanner'
import rowStyles from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { prefersStillness } from '../canvas/cameraContext'
import { Back } from '../inspector/BackRow'
import { GoalView, OpenView, RefsView, ScopeView, WalksView } from './Views'
import styles from './Overview.module.css'
import { OVERVIEW_VIEWS, viewCounts } from './lists'

/**
 * The Overview of a board: a list of views at the left and the chosen view beside it. Only one view shows at a time, and the
 * page scrolls while the list stays. Under 900px the list is a row above the view.
 */
export function OverviewPage() {
  const board = useAppStore((s) => s.board)
  const ui = useUiApi()
  const view = useUi((u) => u.overviewView)
  const about = useUi((u) => u.overviewAbout)
  const asked = useUi((u) => u.overviewAsked)
  const page = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  // A section that is chosen fades in, as a page does; a key or less motion has no wait. The first one comes with the page's own fade.
  const shown = useRef(view)
  useLayoutEffect(() => {
    if (shown.current === view) return
    shown.current = view
    if (!lastInputWasKeyboard() && !prefersStillness() && typeof column.current?.animate === 'function')
      column.current.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: DUR.base, easing: EASE_OUT })
  }, [view])
  // A view that was chosen starts at its top, and the view the reader comes back to is where they left it.
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = ui.store.getState().overviewScroll
  }, [asked, ui])
  // A link elsewhere asked for one entry of this view: it scrolls there and focuses its name, once.
  useEffect(() => {
    if (about === undefined) return
    const name = page.current?.querySelector<HTMLElement>(`[data-about-link="${CSS.escape(about)}"]`)
    if (name) {
      name.scrollIntoView({ block: 'start' })
      name.focus({ preventScroll: true })
    }
    ui.takeAbout()
  }, [about, view, ui])
  const hasBoard = board !== undefined
  // The notices float over the top of the window. The frame starts below them while any shows, so none covers a heading.
  useLayoutEffect(() => {
    const root = page.current
    const notices = root?.closest('main')?.querySelector<HTMLElement>('[data-notices]')
    if (!root || !notices) return
    const room = () => {
      const at = notices.getBoundingClientRect()
      root.style.setProperty('--notice-room', at.height > 0 ? `${Math.ceil(at.bottom - root.getBoundingClientRect().top) + 8}px` : '0px')
    }
    room()
    const observer = new ResizeObserver(room)
    observer.observe(notices)
    return () => observer.disconnect()
  }, [hasBoard])
  if (!board) return null
  const counts = viewCounts(board)
  return (
    <div
      ref={page}
      className={styles.page}
      data-testid="overview"
      role="region"
      aria-label="Overview"
      tabIndex={-1}
      onScroll={(e) => ui.store.setState({ overviewScroll: e.currentTarget.scrollTop })}
    >
      <div className={styles.frame}>
        <nav className={styles.nav} aria-label="Overview">
          <Back onPage className={styles.back} />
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
              {/* As in every list, a number says how much is there, and nothing there has no number. */}
              {!!counts[id] && <span className={rowStyles.meta}>{counts[id]}</span>}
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
      </div>
    </div>
  )
}
