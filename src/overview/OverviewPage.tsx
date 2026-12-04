import { useCallback, useEffect, useRef } from 'react'
import { BoardProblem } from '../app/RevisionBanner'
import { Rail, SectionRow } from './Rail'
import {
  About,
  ConnectionsSection,
  Footer,
  NeedsSection,
  NothingSection,
  OpenSection,
  PartsSection,
  ScopeSection,
  StartSection,
  YoursSection,
} from './Sections'
import styles from './Overview.module.css'
import { foldOf } from './fold'
import { usePage } from './pageState'
import { useBrief } from './useBrief'
import { useNarrow } from './useNarrow'
import { useRowKeys } from './useRowKeys'
import { useSections } from './useSections'

/**
 * The Overview of a board: the left list and one column of sections whose rows open in place. Under 900px the list is a row above
 * the column. The sidebar beside it shows whatever a row selects.
 */
export function OverviewPage() {
  const page = usePage()
  const brief = useBrief(page)
  const narrow = useNarrow()
  const root = useRef<HTMLDivElement>(null)
  const nav = useSections(root, page.boardId)
  const keys = useRowKeys(root)
  const { isClosed, toggleGroup, openGroup, openMore } = page

  // Find in page found text in a fold: open the fold, so that its link and its head say what the page shows.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const onFound = (event: Event) => {
      const fold = foldOf(event)
      if (!fold) return
      if (fold[0] === 'group') openGroup(fold[1])
      else openMore(fold[1])
    }
    el.addEventListener('beforematch', onFound)
    return () => el.removeEventListener('beforematch', onFound)
  }, [openGroup, openMore])

  // A group of the list: opens it when it is closed, scrolls to its head and puts focus there.
  const jumpGroup = useCallback(
    (key: string) => {
      if (isClosed(key)) toggleGroup(key)
      requestAnimationFrame(() => {
        const head = root.current?.querySelector<HTMLElement>(`[data-section="parts"] [data-head="${CSS.escape(key)}"]`)
        if (!head) return
        nav.toGroup(head)
        head.focus({ preventScroll: true })
      })
    },
    [isClosed, toggleGroup, nav],
  )

  if (!brief) return null
  return (
    <div ref={root} className={styles.page} data-testid="overview" role="region" aria-label="Overview" tabIndex={-1} data-overview-page="">
      {narrow && <SectionRow brief={brief} nav={nav} onGroup={jumpGroup} />}
      <div className={styles.grid} data-brief-grid="" data-narrow={narrow || undefined}>
        {!narrow && <Rail brief={brief} nav={nav} onGroup={jumpGroup} />}
        <div className={styles.doc}>
          <div className={styles.column}>
            <BoardProblem className={styles.problem} />
            <About brief={brief} />
            <NeedsSection brief={brief} />
            <StartSection brief={brief} />
            <NothingSection brief={brief} />
            <PartsSection brief={brief} keys={keys} />
            <ConnectionsSection brief={brief} keys={keys} />
            <OpenSection brief={brief} keys={keys} />
            <YoursSection brief={brief} keys={keys} />
            <ScopeSection brief={brief} />
            <Footer brief={brief} />
          </div>
        </div>
      </div>
    </div>
  )
}
