import { clsx } from 'clsx'
import { ArrowRight, CircleDashed, Diff, Eye, GitCommitHorizontal, Search, Send, X } from 'lucide-react'
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { WatchedPath } from '../app/WatchBadge'
import { useWatched } from '../app/watched'
import buttons from '../app/buttons.module.css'
import { Kbd } from '../app/Kbd'
import { BoardProblem } from '../app/RevisionBanner'
import rowStyles from '../app/rows.module.css'
import { Segmented, type SegmentedOption } from '../app/Segmented'
import { selectQuietly } from '../app/drawerFocus'
import { useAppDispatch, useAppStore } from '../app/store'
import { useUiApi } from '../app/ui'
import { endName } from '../canvas/bundleWords'
import { CameraSlotContext } from '../canvas/cameraContext'
import { buildFeedback, unsentCount } from '../feedback/build'
import { shortDate } from '../inspector/names'
import { LESSON_IDS } from '../lessons/catalog'
import { hasChanges, reviewCounts } from '../notes/review'
import { StatusGlyph } from '../status/StatusGlyph'
import type { ItemState } from '../status/state'
import { useOverviewActions } from './actions'
import { ConnectionsSection } from './ConnectionsSection'
import { onOverviewTab, overviewMemory, rememberRow, rememberScroll } from './memory'
import { changeCounts, changeLine, isGoalClamped, partGroups, plural, questionGroups, responseLine, type PartFilter } from './model'
import styles from './Overview.module.css'
import { PartsSection } from './PartsSection'
import { QuestionsSection } from './QuestionsSection'
import type { RowSelection } from './rowState'

/** One line of Needs you. A line with no state is not about the user's own items. */
interface Need {
  key: string
  state?: ItemState
  text: string
  group: string
}

type Tab = 'parts' | 'connections' | 'questions'

const LESSON_SET: ReadonlySet<string> = new Set(LESSON_IDS)
const SELECTABLE: ReadonlySet<string> = new Set(['component', 'proposal', 'relationship', 'link'])

/** The tables are rows of one list: J, K, and the arrow keys move between them and select what they land on. */
const ROWS = '[data-table] [data-row], [data-table] [data-head]'

/**
 * The Overview of a board, as a dense list: title, goal and a strip of facts, what waits for the user, and a tab bar
 * over three tables, Parts, Connections, and Questions. The sidebar beside it shows whatever a row selects.
 */
export function OverviewPage() {
  const { board, layer, changes, previous, selection } = useAppStore(
    useShallow((s) => ({ board: s.board, layer: s.layer, changes: s.changes, previous: s.previousBoard, selection: s.selection })),
  )
  const page = useRef<HTMLDivElement>(null)
  const dispatch = useAppDispatch()
  const ui = useUiApi()
  const watched = useWatched()
  const camera = useContext(CameraSlotContext)
  const boardId = board?.id ?? ''
  const actions = useOverviewActions(boardId)
  const [tab, setTabState] = useState<Tab>(() => overviewMemory(boardId).tab)
  const [filter, setFilter] = useState<PartFilter>({ query: '', mode: 'all' })
  // Set when a bundle on the map sent the user here. It stays until the user clears it or opens another row.
  const [between, setBetweenState] = useState(() => overviewMemory(boardId).between)
  const [goalOpen, setGoalOpen] = useState(false)
  const [goalLong, setGoalLong] = useState(false)
  const goal = useRef<HTMLParagraphElement>(null)

  const groups = useMemo(() => (board && layer ? partGroups(board, layer, LESSON_SET) : []), [board, layer])
  const questions = useMemo(() => (board && layer ? questionGroups(board, layer) : []), [board, layer])
  const counts = useMemo(() => reviewCounts(board, layer, changes), [board, layer, changes])
  const unsent = useMemo(() => {
    if (!board || !layer) return 0
    return unsentCount(buildFeedback(board, layer, { id: 'feedback-preview', now: new Date(0), scene: camera.get()?.scene() }))
  }, [board, layer, camera])

  const setBetween = (next: typeof between) => {
    overviewMemory(boardId).between = next
    setBetweenState(next)
  }

  const setTab = (next: Tab) => {
    // The pair narrows the Connections tab only: another tab ends it.
    if (next !== tab) setBetween(undefined)
    overviewMemory(boardId).tab = next
    setTabState(next)
  }

  // The tab commands (keys 1, 2, 3) bring a table to the front. The row that had focus is about to go, so the page keeps it for the next key.
  useEffect(
    () =>
      onOverviewTab(() => {
        const memory = overviewMemory(boardId)
        setTabState(memory.tab)
        setBetweenState(memory.between)
        page.current?.focus({ preventScroll: true })
      }),
    [boardId],
  )

  // Back at the page: the scroll position returns, and focus goes to the row the user left from.
  useLayoutEffect(() => {
    const el = page.current
    if (!el) return
    const memory = overviewMemory(boardId)
    el.scrollTop = memory.scroll
    const row = memory.row && [...el.querySelectorAll<HTMLElement>('[data-row]')].find((r) => r.dataset.row === memory.row)
    if (row) {
      row.focus({ preventScroll: true })
      // Once the page has its final height, the sections and the fonts have settled, so the middle is the real middle.
      if (memory.reveal) requestAnimationFrame(() => requestAnimationFrame(() => row.isConnected && row.scrollIntoView({ block: 'center' })))
    } else el.focus({ preventScroll: true })
    memory.reveal = false
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page opens
  }, [])

  useLayoutEffect(() => {
    const el = goal.current
    if (!el || goalOpen) return
    const check = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight) || 20
      setGoalLong(isGoalClamped(el.scrollHeight, el.clientHeight, lineHeight))
    }
    check()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [board?.goal, goalOpen])

  if (!board || !layer) return null
  const change = changeCounts(changes)
  const line = changeLine(change, board.revision)
  const changed = hasChanges(changes)
  const undecidedParts = board.components.filter((c) => c.source.kind === 'agent-proposal').length
  const undecidedLines = board.relationships.filter((r) => r.source.kind === 'agent-proposal').length
  const undecided = undecidedParts + undecidedLines
  const lastSent = layer.sent
  const response = responseLine(board, layer)
  const wanted: (Need | undefined)[] = [
    counts.answers > 0 ? { key: 'answers', state: 'answered', text: plural(counts.answers, 'answer', 'answers') + ' to read', group: 'Answers' } : undefined,
    counts.relinking > 0
      ? { key: 'relinking', state: 'relinking', text: `${counts.relinking} ${counts.relinking === 1 ? 'needs' : 'need'} relinking`, group: 'Needs relinking' }
      : undefined,
    counts.outdated > 0 ? { key: 'outdated', state: 'outdated', text: `${counts.outdated} possibly outdated`, group: 'Possibly outdated' } : undefined,
    changed && line ? { key: 'changes', text: line, group: `Changed in revision ${board.revision}` } : undefined,
  ]
  const needs = wanted.filter((n): n is Need => n !== undefined)
  const showNeeds = needs.length > 0 || unsent > 0
  const partTotal = groups.reduce((n, g) => n + g.rows.length, 0)
  const connectionTotal = board.relationships.length + layer.links.length
  const questionTotal = board.items.length
  const tabOptions: readonly SegmentedOption<Tab>[] = [
    { value: 'parts', label: 'Parts', count: partTotal, controls: 'ov-panel' },
    { value: 'connections', label: 'Connections', count: connectionTotal, controls: 'ov-panel' },
    { value: 'questions', label: 'Questions', count: questionTotal, controls: 'ov-panel' },
  ]

  const select = (next: RowSelection) => dispatch({ type: 'select', selection: next })
  const openOnMap = (next: RowSelection, key: string) => actions.openOnMap(next, key)

  const showUndecided = () => {
    setFilter({ query: '', mode: 'undecided' })
    setTab(undecidedParts > 0 ? 'parts' : 'connections')
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target as HTMLElement
    if (target.matches('input, textarea, [contenteditable="true"]')) return
    if (event.key === 'Escape') {
      if (selection) dispatch({ type: 'select', selection: undefined })
      return
    }
    const step = event.key === 'j' || event.key === 'ArrowDown' ? 1 : event.key === 'k' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    const all = [...(page.current?.querySelectorAll<HTMLElement>(ROWS) ?? [])]
    const here = target.closest<HTMLElement>('[data-row], [data-head]')
    // From the page itself, the first key goes to the first row.
    const next = here ? all[all.indexOf(here) + step] : step === 1 && target === page.current ? all[0] : undefined
    if (!here && target !== page.current) return
    event.preventDefault()
    if (!next) return
    next.focus({ preventScroll: true })
    // Into view by its scroll margin, so a row lands below the sticky heads instead of under them.
    next.scrollIntoView({ block: 'nearest' })
    const { type, id } = next.dataset
    if (id && type && SELECTABLE.has(type)) {
      // At mid width the keys move the selection without opening the drawer over the list.
      selectQuietly(type, id)
      dispatch({ type: 'select', selection: { type, id } as RowSelection })
    }
  }

  const head = (
    <header className={styles.head}>
      <h1 className={styles.title}>{board.title}</h1>
      <p ref={goal} className={styles.goal} data-open={goalOpen || undefined}>
        {board.goal}
      </p>
      {(goalLong || goalOpen) && (
        <button
          type="button"
          className={clsx(buttons.button, buttons.link, buttons.small, styles.more)}
          aria-expanded={goalOpen}
          onClick={() => setGoalOpen(!goalOpen)}
        >
          {goalOpen ? 'Show less' : 'Show more'}
        </button>
      )}
      <div className={styles.props}>
        <span className={styles.prop}>
          <GitCommitHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />
          Revision {board.revision}
          {changed && change.parts > 0 && previous && (
            <button
              type="button"
              className={clsx(buttons.button, buttons.link, buttons.small, styles.propLink)}
              data-row="prop:changes"
              onClick={() => actions.openReview(`Changed in revision ${board.revision}`, 'prop:changes')}
            >
              {plural(change.parts, 'part', 'parts')} changed since {previous.revision}
            </button>
          )}
        </span>
        <span className={styles.prop} title={lastSent ? `Revision ${lastSent.baseRevision}` : undefined}>
          <Send size={14} strokeWidth={1.5} aria-hidden="true" />
          {lastSent ? `Last sent ${shortDate(lastSent.at)}` : 'Not sent yet'}
        </span>
        {undecided > 0 && (
          <span className={styles.prop}>
            <CircleDashed size={14} strokeWidth={1.5} aria-hidden="true" />
            <button
              type="button"
              className={clsx(buttons.button, buttons.link, buttons.small, styles.propLink)}
              data-row="prop:undecided"
              onClick={showUndecided}
            >
              {undecided} undecided
            </button>
          </span>
        )}
        {watched !== undefined && (
          <span className={styles.prop}>
            <Eye size={14} strokeWidth={1.5} aria-hidden="true" />
            <WatchedPath folder={watched} />
          </span>
        )}
      </div>
    </header>
  )

  const needsSection = showNeeds && (
    <section className={styles.needs} aria-labelledby="ov-needs" data-section="needs">
      <h2 id="ov-needs" className={styles.needsHeading}>
        <span className={styles.needsDot} aria-hidden="true" />
        Needs you
      </h2>
      <div className={styles.needsCard} data-raised="">
        <ul className={styles.list}>
          {needs.map(({ key, state, text, group }) => (
            <li key={key}>
              <button type="button" className={rowStyles.row} data-row={`needs:${key}`} onClick={() => actions.openReview(group, `needs:${key}`)}>
                {state ? <StatusGlyph state={state} withWord /> : <Diff className={rowStyles.icon} size={14} strokeWidth={1.5} aria-hidden="true" />}
                <span className={styles.grow}>{text}</span>
                <ArrowRight className={rowStyles.go} size={12} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </li>
          ))}
          {unsent > 0 && (
            <li className={styles.unsent}>
              <span className={styles.lineStatic}>
                <StatusGlyph state="unsent" withWord />
                <span className={styles.yoursText}>{plural(unsent, 'item', 'items')} not sent</span>
              </span>
              <button type="button" className={clsx(buttons.button, buttons.primary, buttons.small)} data-row="needs:send" onClick={() => ui.setSendOpen(true)}>
                Send to agent
              </button>
            </li>
          )}
        </ul>
      </div>
      {response && <p className={styles.note}>{response}</p>}
    </section>
  )

  const tabBar = (
    <div className={styles.tabBar}>
      <Segmented kind="tabs" label="Overview" value={tab} options={tabOptions} onChange={setTab} />
      {between && tab === 'connections' && (
        <PairChip a={endName(board, layer.proposals, between.a)} b={endName(board, layer.proposals, between.b)} onClear={() => setBetween(undefined)} />
      )}
      {filter.mode !== 'all' && tab !== 'questions' && (
        <button type="button" className={clsx(buttons.button, buttons.small)} onClick={() => setFilter({ ...filter, mode: 'all' })}>
          Undecided
          <span aria-hidden="true"> ×</span>
          <span className="sr-only">, clear</span>
        </button>
      )}
      <label className={styles.filter}>
        <Search size={14} strokeWidth={1.5} aria-hidden="true" />
        <input
          type="search"
          name="filter"
          data-overview-filter=""
          placeholder="Filter"
          aria-label={`Filter ${tab}`}
          aria-keyshortcuts="/"
          value={filter.query}
          onChange={(e) => setFilter({ ...filter, query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.stopPropagation()
            if (filter.query !== '') setFilter({ ...filter, query: '' })
            else (e.target as HTMLElement).blur()
          }}
        />
        {filter.query === '' && <Kbd className={styles.kbd}>/</Kbd>}
      </label>
    </div>
  )

  return (
    <div
      ref={page}
      className={styles.page}
      data-testid="overview"
      role="region"
      aria-label="Overview"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        rememberScroll(board.id, e.currentTarget.scrollTop)
      }}
      onFocus={(e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row]')
        if (row?.dataset.row) rememberRow(board.id, row.dataset.row)
      }}
    >
      <BoardProblem className={styles.problem} />
      {head}
      {needsSection}
      {tabBar}
      <div id="ov-panel" role="tabpanel" aria-label={tabOptions.find((o) => o.value === tab)?.label as string}>
        {tab === 'parts' && (
          <PartsSection
            groups={groups}
            groupIds={board.groups.map((g) => g.id)}
            filter={filter}
            boardId={board.id}
            selection={selection}
            onSelect={select}
            open={(row, key) => openOnMap({ type: row.type, id: row.id }, key)}
          />
        )}
        {tab === 'connections' && (
          <ConnectionsSection board={board} layer={layer} filter={filter} between={between} selection={selection} onSelect={select} open={openOnMap} />
        )}
        {tab === 'questions' && (
          <QuestionsSection groups={questions} query={filter.query} boardId={board.id} selection={selection} onSelect={select} open={openOnMap} />
        )}
      </div>
    </div>
  )
}

/** The pair of ends the Connections tab is narrowed to. Only its button, another tab, or another "Show on Overview" ends it. */
function PairChip({ a, b, onClear }: { a: string; b: string; onClear: () => void }) {
  return (
    <span className={styles.pair} data-between="" title={`${a} and ${b}`}>
      <span className={styles.pairName}>{a}</span>
      <span className={styles.pairAnd}>and</span>
      <span className={styles.pairName}>{b}</span>
      <button type="button" className={styles.pairClear} aria-label="Show all connections" title="Show all connections" onClick={onClear}>
        <X size={12} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </span>
  )
}
