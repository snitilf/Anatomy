import { clsx } from 'clsx'
import { useEffect, useLayoutEffect, useRef } from 'react'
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
  const asked = useUi((u) => u.overviewAsked)
  const column = useRef<HTMLDivElement>(null)
  // A view that was chosen starts at its top, and the view the reader comes back to is where they left it.
  useLayoutEffect(() => {
    if (column.current) column.current.scrollTop = ui.store.getState().overviewScroll
  }, [asked, ui])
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
  // The map of the Goal view sits on its box. The place of the box, in the panel, goes to the shell as four custom properties.
  const page = useRef<HTMLDivElement>(null)
  const hasBoard = board !== undefined
  useLayoutEffect(() => {
    const root = page.current
    const box = root?.querySelector<HTMLElement>('[data-overview-map]')
    const host = root?.closest<HTMLElement>('main')
    if (!root || !box || !host) return
    const place = () => {
      const at = box.getBoundingClientRect()
      const from = root.getBoundingClientRect()
      host.style.setProperty('--map-x', `${at.left - from.left}px`)
      host.style.setProperty('--map-y', `${at.top - from.top}px`)
      host.style.setProperty('--map-w', `${at.width}px`)
      host.style.setProperty('--map-h', `${at.height}px`)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(box)
    observer.observe(root)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [view, hasBoard])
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
    <div ref={page} className={styles.page} data-testid="overview" role="region" aria-label="Overview" tabIndex={-1} data-overview-page="">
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
        <div ref={column} className={styles.view} data-overview-column="" onScroll={(e) => ui.store.setState({ overviewScroll: e.currentTarget.scrollTop })}>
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
