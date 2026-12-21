import { clsx } from 'clsx'
import { Fragment, useContext, useMemo, type ReactNode } from 'react'
import { GroupDot } from '../app/GroupDot'
import { ITEM_LABEL, ITEM_MEANING } from '../app/labels'
import { useAppStore } from '../app/store'
import { Term } from '../app/Term'
import { useUiApi } from '../app/ui'
import { useWatched } from '../app/watched'
import { WatchedPath } from '../app/WatchBadge'
import type { Board } from '../board/schema'
import { CameraSlotContext } from '../canvas/cameraContext'
import { previewFeedback, unsentCount } from '../feedback/build'
import { shortDate } from '../inspector/names'
import { plural, roundCounts } from '../layer/round'
import { plainText } from '../text/markdown'
import { WalkList } from '../scenarios/WalkList'
import { useOverviewActions, type OverviewActions } from './actions'
import styles from './Overview.module.css'
import { openGroups, refEntries } from './lists'

/** A name that shows a part or a connection on the map. */
function About({
  id,
  target,
  actions,
  children,
}: {
  id: string
  target: { type: 'component' | 'relationship'; id: string }
  actions: OverviewActions
  children: ReactNode
}) {
  return (
    <button type="button" className={styles.link} data-about-link={id} onClick={() => actions.showOnMap(target)}>
      {children}
    </button>
  )
}

/** The board title and goal, what waits for the user, and the box that the map takes. */
export function GoalView({ board }: { board: Board }) {
  const ui = useUiApi()
  const actions = useOverviewActions()
  const layer = useAppStore((s) => s.layer)
  const changes = useAppStore((s) => s.changes)
  const camera = useContext(CameraSlotContext)
  const waiting = useMemo(() => {
    if (!layer) return { answers: 0, changes: 0, notes: 0, unsent: 0 }
    const round = roundCounts(board, layer, changes)
    return { answers: round.answers, changes: round.changes, notes: round.notes, unsent: unsentCount(previewFeedback(board, layer, camera.get()?.scene())) }
  }, [board, layer, changes, camera])
  const links: { key: string; text: string; run: () => void }[] = []
  if (waiting.answers > 0) links.push({ key: 'answers', text: `${plural(waiting.answers, 'answer', 'answers')} from Agent`, run: actions.openReview })
  if (waiting.changes > 0) links.push({ key: 'changes', text: `${plural(waiting.changes, 'change', 'changes')} to approve`, run: actions.openReview })
  if (waiting.notes > 0) links.push({ key: 'notes', text: `${plural(waiting.notes, 'note', 'notes')} to check`, run: actions.openReview })
  if (waiting.unsent > 0) links.push({ key: 'unsent', text: `${plural(waiting.unsent, 'note', 'notes')} of yours not sent`, run: () => ui.setSendOpen(true) })
  return (
    <>
      <h1 className={styles.title} tabIndex={-1} dir="auto">
        {board.title}
      </h1>
      <p className={styles.goal} dir="auto">
        {board.goal}
      </p>
      <p className={styles.waiting} data-waiting="">
        {links.length === 0 ? (
          <span className={styles.label}>Nothing is waiting for you.</span>
        ) : (
          <>
            <span className={styles.label}>Waiting for you</span>
            {links.map((l) => (
              <button key={l.key} type="button" className={styles.link} data-waiting-for={l.key} onClick={l.run}>
                {l.text}
              </button>
            ))}
          </>
        )}
      </p>
    </>
  )
}

/** What the board covers and leaves out, and the facts of this revision. */
export function ScopeView({ board }: { board: Board }) {
  const watched = useWatched()
  const layer = useAppStore((s) => s.layer)
  const sent = layer?.sent ? shortDate(layer.sent.at) : undefined
  const pair = (name: string, items: readonly string[]) =>
    items.length > 0 && (
      <div className={styles.pair}>
        <h3 className={`${styles.name} ${styles.label}`}>{name}</h3>
        <ul className={styles.bullets}>
          {items.map((text, i) => (
            <li key={i} dir="auto">
              {text}
            </li>
          ))}
        </ul>
      </div>
    )
  const { includes, excludes } = board.scope
  return (
    <>
      <h2 className={styles.title} tabIndex={-1}>
        On this board
      </h2>
      {includes.length + excludes.length === 0 && <p className={styles.quiet}>The board does not say what it covers.</p>}
      {pair('Covered', includes)}
      {pair('Left out', excludes)}
      <p className={styles.facts}>
        {[`Revision ${board.revision}`, sent ? `last sent ${sent}` : 'not sent yet'].join(', ')}
        {watched !== undefined && (
          <>
            {', watching '}
            <WatchedPath folder={watched} />
          </>
        )}
      </p>
    </>
  )
}

export function WalksView({ board }: { board: Board }) {
  const actions = useOverviewActions()
  return (
    <>
      <h2 className={styles.title} tabIndex={-1}>
        Walkthroughs
      </h2>
      {board.scenarios.length === 0 ? (
        <p className={styles.quiet}>This board has no walkthroughs yet.</p>
      ) : (
        <WalkList board={board} large onPlay={actions.play} />
      )}
    </>
  )
}

/** Every open item, under the name of what it is about. */
export function OpenView({ board }: { board: Board }) {
  const actions = useOverviewActions()
  const groups = useMemo(() => openGroups(board), [board])
  return (
    <>
      <h2 className={styles.title} tabIndex={-1}>
        Open items
      </h2>
      {groups.length === 0 && <p className={styles.quiet}>Nothing is open.</p>}
      {groups.map((g) => (
        <section key={g.key} className={styles.pair} data-open-group={g.key} aria-label={g.name}>
          <h3 className={clsx(styles.name, styles.about)} dir="auto">
            {/* Every name has the dot's column, empty when it has no dot, so all names start at one left edge. */}
            <span className={styles.slot}>{g.marker && <GroupDot target={g.marker} className={styles.dot} />}</span>
            {g.target ? (
              <About id={g.key} target={g.target} actions={actions}>
                {g.name}
              </About>
            ) : (
              g.name
            )}
          </h3>
          <ul className={styles.bullets}>
            {g.items.map((item) => (
              <li key={item.id} data-item-kind={item.kind} dir="auto">
                {item.kind !== 'question' && (
                  <>
                    <span className={styles.kind}>
                      <Term meaning={ITEM_MEANING[item.kind]}>{ITEM_LABEL[item.kind]}</Term>
                      {': '}
                    </span>
                  </>
                )}
                {plainText(item.text)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

/** Every file or document that the board cites, once, and what cites it. */
export function RefsView({ board }: { board: Board }) {
  const actions = useOverviewActions()
  const entries = useMemo(() => refEntries(board), [board])
  return (
    <>
      <h2 className={styles.title} tabIndex={-1}>
        References
      </h2>
      {entries.length === 0 && <p className={styles.quiet}>This board names no files.</p>}
      <ul className={styles.refs}>
        {entries.map((e) => (
          <li key={e.key} data-ref={e.key}>
            <p>
              <span className={styles.name}>{e.label}</span>
              {e.path && <code className={styles.path}>{e.path}</code>}
            </p>
            {e.note && <p className={styles.note}>{e.note}</p>}
            <p className={styles.cited}>
              {'Cited by '}
              {e.citedBy.map((c, i) => (
                <Fragment key={c.id}>
                  {i > 0 && ', '}
                  <About id={c.id} target={c} actions={actions}>
                    {c.name}
                  </About>
                </Fragment>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </>
  )
}
