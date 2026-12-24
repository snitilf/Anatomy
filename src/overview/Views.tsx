import { clsx } from 'clsx'
import { Fragment, useContext, useMemo, type ReactNode } from 'react'
import buttons from '../app/buttons.module.css'
import { GroupDot } from '../app/GroupDot'
import { ITEM_LABEL, ITEM_MEANING } from '../app/labels'
import { useAppStore } from '../app/store'
import { Term } from '../app/Term'
import { useUiApi } from '../app/ui'
import { useWatched } from '../app/watched'
import { WatchedPath } from '../app/WatchBadge'
import type { Board, BoardItem } from '../board/schema'
import { CameraSlotContext } from '../canvas/cameraContext'
import { previewFeedback, unsentCount } from '../feedback/build'
import { CaretRight } from '../icons/icons'
import { shortDate } from '../inspector/names'
import { plural, roundCounts } from '../layer/round'
import { plainText } from '../text/markdown'
import { startEntries } from '../scenarios/startEntries'
import { useOverviewActions, type OverviewActions } from './actions'
import styles from './Overview.module.css'
import { openGroups, refEntries } from './lists'
import { madeOf } from './madeOf'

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

/** The board title and goal, what waits for the user, the way into the first walkthrough, and what the board is made of. */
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
  const first = board.scenarios[0]
  return (
    <>
      <h1 className={styles.title} tabIndex={-1} dir="auto">
        {board.title}
      </h1>
      <p className={styles.goal} dir="auto">
        {board.goal}
      </p>
      {links.length > 0 && (
        <p className={styles.waiting} data-waiting="">
          <span className={styles.name}>
            <span className={styles.signal} aria-hidden="true" />
            Waiting for you
          </span>
          {links.map((l) => (
            <button key={l.key} type="button" className={styles.link} data-waiting-for={l.key} onClick={l.run}>
              {l.text}
            </button>
          ))}
        </p>
      )}
      {first && (
        <div className={styles.start}>
          <button type="button" className={clsx(buttons.button, buttons.primary)} onClick={() => actions.play(first.id)}>
            Start the first walkthrough
          </button>
          <p className={styles.quiet}>
            <bdi>{first.title}</bdi> · {plural(first.steps.length, 'step', 'steps')}
          </p>
        </div>
      )}
      <MadeOf board={board} actions={actions} />
    </>
  )
}

/** Links to parts or connections, in one line that wraps. */
function Links({ list, actions }: { list: readonly { type: 'component' | 'relationship'; id: string; name: string }[]; actions: OverviewActions }) {
  return (
    <ul className={styles.links}>
      {list.map((c) => (
        <li key={c.id} dir="auto">
          <About id={c.id} target={c} actions={actions}>
            {c.name}
          </About>
        </li>
      ))}
    </ul>
  )
}

/** Each group with its circle and its name, and beside them its own description and its parts, as links that open them on the map. */
function MadeOf({ board, actions }: { board: Board; actions: OverviewActions }) {
  const { components, groups } = board
  return (
    <section className={styles.made}>
      <div className={styles.head}>
        <h2 className={styles.label}>What it is made of</h2>
        <p className={styles.quiet}>
          {plural(components.length, 'part', 'parts')}
          {groups.length > 0 && `, ${plural(groups.length, 'group', 'groups')}`}
        </p>
      </div>
      {madeOf(board).map((block) => (
        <div key={block.key} className={clsx(styles.pair, block.name === undefined && styles.alone)} data-block={block.key}>
          {block.name !== undefined && (
            <h3 className={clsx(styles.name, styles.about)} dir="auto">
              <span className={styles.slot}>{block.marker && <GroupDot target={block.marker} className={styles.dot} />}</span>
              {block.name}
            </h3>
          )}
          <div className={styles.words}>
            {block.description !== undefined && (
              <p className={styles.note} dir="auto">
                {block.description}
              </p>
            )}
            {block.parts.length > 0 && <Links list={block.parts.map((c) => ({ type: 'component', id: c.id, name: c.label }))} actions={actions} />}
          </div>
        </div>
      ))}
    </section>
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
        <h3 className={styles.name}>{name}</h3>
        <ul className={styles.items}>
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
      <div className={styles.foot}>
        <p className={styles.facts}>
          <span>{[`Revision ${board.revision}`, sent ? `last sent ${sent}` : 'not sent yet', ...(watched === undefined ? [] : ['watching'])].join(', ')}</span>
          {watched !== undefined && <WatchedPath folder={watched} />}
        </p>
      </div>
    </>
  )
}

/** Every walkthrough with what it is about and its own Start. The one that was started is open in the panel afterwards. */
export function WalksView({ board }: { board: Board }) {
  const ui = useUiApi()
  const actions = useOverviewActions()
  return (
    <>
      <h2 className={styles.title} tabIndex={-1}>
        Walkthroughs
      </h2>
      {board.scenarios.length === 0 ? (
        <p className={styles.quiet}>This board has no walkthroughs yet.</p>
      ) : (
        <ul className={styles.list}>
          {startEntries(board).map((w) => (
            <li key={w.id} className={styles.pair} data-walk={w.id}>
              <div>
                <h3 className={styles.name} dir="auto">
                  {w.title}
                </h3>
                <p className={styles.small}>{plural(w.steps, 'step', 'steps')}</p>
              </div>
              <div className={styles.play}>
                <p className={styles.note} dir="auto">
                  {w.says}
                </p>
                <button
                  type="button"
                  className={clsx(buttons.button, buttons.outline)}
                  aria-label={`Start ${w.title}`}
                  onClick={() => {
                    ui.setWalkOpen(w.id)
                    actions.play(w.id)
                  }}
                >
                  Start
                  <CaretRight size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** How many of each kind are open, questions first. A kind with a meaning says it on the word, once for the page. */
function Kinds({ items }: { items: readonly BoardItem[] }) {
  const kinds = (['question', 'unknown', 'assumption'] as const)
    .map((kind) => ({ kind, n: items.filter((i) => i.kind === kind).length }))
    .filter(({ n }) => n > 0)
  return (
    <p className={styles.lede}>
      {kinds.map(({ kind, n }, i) => {
        const word = `${ITEM_LABEL[kind].toLowerCase()}${n === 1 ? '' : 's'}`
        return (
          <Fragment key={kind}>
            {i > 0 && (i === kinds.length - 1 ? ' and ' : ', ')}
            {n}{' '}
            {kind === 'question' ? (
              word
            ) : (
              <Term meaning={ITEM_MEANING[kind]} side="bottom">
                {word}
              </Term>
            )}
          </Fragment>
        )
      })}
    </p>
  )
}

/** Every open item, beside the name of what it is about. */
export function OpenView({ board }: { board: Board }) {
  const actions = useOverviewActions()
  const groups = useMemo(() => openGroups(board), [board])
  return (
    <>
      <h2 className={styles.title} tabIndex={-1}>
        Open items
      </h2>
      {groups.length === 0 ? <p className={styles.quiet}>Nothing is open.</p> : <Kinds items={board.items} />}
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
          <ul className={clsx(styles.items, styles.kinds)}>
            {g.items.map((item) => (
              <li key={item.id} data-item-kind={item.kind}>
                <span className={styles.kind}>{ITEM_LABEL[item.kind]}</span>
                <span dir="auto">{plainText(item.text)}</span>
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
      <ul className={styles.list}>
        {entries.map((e) => (
          <li key={e.key} className={styles.pair} data-ref={e.key}>
            <div>
              <h3 className={styles.name} dir="auto">
                {e.label}
              </h3>
              {/* A path breaks after a folder, and inside a name only when the name alone is too long. */}
              {e.path && (
                <code className={styles.path}>
                  {e.path.split(/(?<=\/)/).map((name, i) => (
                    <span key={i}>{name}</span>
                  ))}
                </code>
              )}
            </div>
            <div className={styles.words}>
              {e.note && (
                <p className={styles.note} dir="auto">
                  {e.note}
                </p>
              )}
              <div className={styles.cited}>
                <span>Cited by</span>
                <Links list={e.citedBy} actions={actions} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
