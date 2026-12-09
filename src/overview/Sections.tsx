import { clsx } from 'clsx'
import { ArrowRight, Check, ChevronDown, CircleHelp, GraduationCap, Lightbulb, Minus, Play, SearchX, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { GroupMarker } from '../app/GroupMarker'
import { useAppStore } from '../app/store'
import { useUiApi } from '../app/ui'
import { useWatched } from '../app/watched'
import { WatchedPath } from '../app/WatchBadge'
import { endName } from '../canvas/bundleWords'
import { StatusGlyph } from '../status/StatusGlyph'
import { stateTextColor } from '../status/state'
import { useRowActions } from './actions'
import { isCapped, isWaiting, type ConnItem, type GroupBlock, type PartItem, type QuestionBlock, type QuestionItem, type YoursItem } from './brief'
import { ClampText, CutText, KindGlyph, LeadBox, SignalCell } from './cells'
import { QUIET_BUTTON, SELECTABLE } from './classes'
import { EmptyLine, Goal, NoMatchLine, PillAction } from './fields'
import { useFolded } from './fold'
import { OpenRow } from './OpenRow'
import styles from './Overview.module.css'
import { usePage } from './pageState'
import type { Brief } from './useBrief'
import type { RowKeys } from './useRowKeys'
import type { SignalKind } from './brief'

/** The id of the heading of a section, for `aria-labelledby`. */
const headingId = (id: string) => `brief-${id}-h`

interface ListProps {
  brief: Brief
  keys: RowKeys
}

/** The rows of a fold. A folded block stays in the page until found, so find in page reaches it, and a match opens it. */
function Fold({ fold, folded, children }: { fold: string; folded: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useFolded(ref, folded)
  return (
    <div ref={ref} data-fold={fold}>
      {children}
    </div>
  )
}

/** One section: its name with its count on the left edge, one hairline, then its rows. */
function Section({
  id,
  title,
  shown,
  total,
  table,
  children,
}: {
  id: string
  title: string
  shown?: number
  total?: number
  table?: string
  children: ReactNode
}) {
  const page = usePage()
  const narrowed = shown !== undefined && total !== undefined && shown !== total
  return (
    <section className={styles.section} data-section={id} data-table={table} aria-labelledby={headingId(id)}>
      <h2 id={headingId(id)} className={styles.h2} tabIndex={-1} data-heading="">
        {title}
        {total !== undefined && total > 0 && <span className={styles.h2Count}>{narrowed ? `${shown} of ${total}` : total}</span>}
        {narrowed && page.query === '' && (
          <button
            type="button"
            className={QUIET_BUTTON}
            onClick={() => {
              page.setUndecided(false)
              page.setBetween(undefined)
            }}
          >
            Show all
          </button>
        )}
      </h2>
      <div className={styles.body}>{children}</div>
    </section>
  )
}

/** A section the filter leaves nothing of is not drawn: the list says 0. */
const isHidden = (shown: number, total: number) => total > 0 && shown === 0

/** One line for the whole page when the filter matches nothing at all. */
export function NothingSection({ brief }: { brief: Brief }) {
  const { shown, filtered } = brief.view
  const { total } = brief.base
  if (!filtered || Object.values(total).every((n) => n === 0) || Object.values(shown).some((n) => n > 0)) return null
  return (
    <section className={styles.section} aria-label="Nothing matches">
      <NoMatchLine />
    </section>
  )
}

/** A row that acts at once: its symbol, its words, and the word at the right end. */
function ActionRow({
  lead,
  title,
  hint,
  end,
  onClick,
  ...rest
}: {
  lead: ReactNode
  title: string
  hint?: string
  end: string
  onClick: () => void
  'data-start'?: string
  'data-need'?: string
  'data-lesson-opener'?: string | undefined
}) {
  return (
    <li className={styles.item}>
      <button type="button" className={clsx(SELECTABLE, styles.row, styles.action)} title={hint || undefined} onClick={onClick} {...rest}>
        <span className={styles.lead} aria-hidden="true">
          {lead}
        </span>
        <CutText text={title} className={styles.name} />
        <span className={styles.end}>
          <span>{end}</span>
          {rest['data-need'] !== undefined && <ArrowRight className={styles.endArrow} size={14} strokeWidth={1.5} aria-hidden="true" />}
        </span>
      </button>
    </li>
  )
}

/** The last row of a capped list. */
function MoreRow({ open, total, onClick }: { open: boolean; total: number; onClick: () => void }) {
  return (
    <div className={styles.item}>
      <button type="button" className={clsx(SELECTABLE, styles.row, styles.more)} aria-expanded={open} onClick={onClick}>
        {open ? 'Show less' : `Show all ${total}`}
      </button>
    </div>
  )
}

/* ----- About ----- */

/** The title, the one pill at its right when something waits, and the goal in two lines. */
export function About({ brief }: { brief: Brief }) {
  const actions = useRowActions()
  const { board } = brief.base
  return (
    <header className={styles.about} data-about="">
      <div className={styles.titleRow}>
        <h1 id={headingId('about')} className={styles.title} tabIndex={-1} dir="auto">
          {board.title}
        </h1>
        <PillAction base={brief.base} actions={actions} />
      </div>
      <Goal text={board.goal} lines={2} className={styles.lede} />
    </header>
  )
}

/* ----- Needs you ----- */

const NEED_VERB: Record<string, string> = { answers: 'Read', relinking: 'Relink', outdated: 'Check' }

/** One row for each thing that waits for the reader, with the action on it. Nothing when nothing waits. */
export function NeedsSection({ brief }: { brief: Brief }) {
  const { needs, unsent } = brief.base
  const actions = useRowActions()
  const page = usePage()
  const ui = useUiApi()
  if (!isWaiting(needs, unsent)) return null
  const response = needs.response !== undefined && !needs.lines.some((l) => l.key === 'answers') ? needs.response : undefined
  return (
    <section className={styles.section} data-needs="" aria-labelledby={headingId('needs')}>
      <h2 id={headingId('needs')} className={styles.h2}>
        Needs you
      </h2>
      <div className={styles.body}>
        <ul className={styles.rows}>
          {needs.lines.map((l) => (
            <ActionRow
              key={l.key}
              data-need={l.key}
              lead={<StatusGlyph state={l.state} />}
              title={l.text}
              end={NEED_VERB[l.key] ?? 'Review'}
              onClick={() => actions.openReview(l.group)}
            />
          ))}
          {response !== undefined && (
            <ActionRow data-need="response" lead={<StatusGlyph state="answered" />} title={response} end="Read" onClick={() => actions.openReview()} />
          )}
          {needs.undecided > 0 && (
            <ActionRow
              data-need="undecided"
              lead={<Lightbulb size={14} strokeWidth={1.5} />}
              title={`${needs.undecided} undecided`}
              end={page.undecided ? 'Show all' : 'Show'}
              onClick={() => page.setUndecided(!page.undecided)}
            />
          )}
          {unsent > 0 && (
            <ActionRow
              data-need="unsent"
              lead={<StatusGlyph state="unsent" />}
              title={`${unsent} not sent`}
              end="Send to agent"
              onClick={() => ui.setSendOpen(true)}
            />
          )}
        </ul>
      </div>
    </section>
  )
}

/* ----- Start here ----- */

const START_LIMIT = 4

export function StartSection({ brief }: { brief: Brief }) {
  const { isMore, toggleMore } = usePage()
  const actions = useRowActions()
  const entries = brief.base.start
  if (entries.length === 0) return null
  const open = isMore('start')
  const shown = open || !isCapped(entries.length, START_LIMIT) ? entries : entries.slice(0, START_LIMIT)
  return (
    <Section id="start" title="Start here">
      <div>
        <ul className={styles.rows} data-pairs={shown.length > 1 || undefined}>
          {shown.map((e) => (
            <ActionRow
              key={e.key}
              data-start={e.key}
              // A lesson returns focus to the row that opened it when it closes.
              data-lesson-opener={e.kind === 'walk' ? undefined : e.partId}
              lead={e.kind === 'walk' ? <Play size={12} strokeWidth={1.5} fill="currentColor" /> : <GraduationCap size={14} strokeWidth={1.5} />}
              title={e.title}
              hint={[e.title, e.says].filter(Boolean).join('. ')}
              end={e.meta}
              onClick={() => (e.kind === 'walk' ? actions.play(e.id) : e.partId && actions.openLesson(e.id, e.partId))}
            />
          ))}
        </ul>
        {isCapped(entries.length, START_LIMIT) && <MoreRow open={open} total={entries.length} onClick={() => toggleMore('start')} />}
      </div>
    </Section>
  )
}

/* ----- Parts ----- */

const renderPart = (r: PartItem, signals: unknown) => (
  <>
    <LeadBox changed={r.changed} yours={r.isYours} planned={r.planned} />
    <ClampText name text={r.label} className={styles.name} />
    <ClampText text={r.summary} className={styles.summary} />
    <span className={styles.signals}>
      {(signals as readonly SignalKind[]).map((kind) => (
        <SignalCell
          key={kind}
          kind={kind}
          count={kind === 'lesson' ? r.lesson : kind === 'open' ? r.open : r.yours}
          {...(kind === 'yours' && r.yoursState ? { state: r.yoursState } : {})}
        />
      ))}
    </span>
    {r.flowText && <span className="sr-only">, {r.flowText}</span>}
  </>
)

/** The head of a block of rows: its symbol, its name and its count. It folds the block, and stays at the top while its rows scroll. */
function BlockHead({
  hook,
  lead,
  label,
  count,
  open,
  fixed,
  group,
  onToggle,
}: {
  hook: string
  lead: ReactNode
  label: string
  count: number
  open: boolean
  fixed: boolean
  group?: boolean
  onToggle: () => void
}) {
  return (
    <h3 className={styles.headItem}>
      <button
        type="button"
        className={clsx(SELECTABLE, styles.row, styles.head)}
        data-head={hook}
        data-group={group || undefined}
        tabIndex={-1}
        aria-expanded={open}
        aria-disabled={fixed || undefined}
        onClick={fixed ? undefined : onToggle}
      >
        <span className={styles.lead} aria-hidden="true">
          {lead}
        </span>
        <span className={styles.headName}>
          <CutText text={label} groupLabel />
          <span className={styles.headCount}>{count}</span>
        </span>
        <ChevronDown className={styles.chevron} size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </h3>
  )
}

function GroupRows({ group, brief, keys }: ListProps & { group: GroupBlock }) {
  const page = usePage()
  const closed = group.head && page.isClosed(group.key)
  return (
    <section className={styles.block} aria-label={group.head ? group.label : 'Parts'}>
      {group.head && (
        <BlockHead
          hook={group.key}
          lead={<GroupMarker target={group.marker} size="head" />}
          group
          label={group.label}
          count={group.rows.length}
          open={!closed}
          fixed={page.filtering}
          onToggle={() => page.toggleGroup(group.key)}
        />
      )}
      <Fold fold={`group:${group.key}`} folded={closed}>
        <ul className={styles.rows} {...keys.listProps(group.label)}>
          {group.rows.map((r) => (
            <OpenRow
              key={r.key}
              row={r}
              picked={page.isPicked(r.key)}
              base={page.isPicked(r.key) ? brief.base : undefined}
              keys={keys}
              itemClassName={styles.item}
              className={clsx(styles.row, styles.partRow)}
              yours={r.isYours}
              extra={brief.base.signals}
              render={renderPart}
            />
          ))}
        </ul>
      </Fold>
    </section>
  )
}

export function PartsSection({ brief, keys }: ListProps) {
  const { total, signals } = brief.base
  const { shown } = brief.view
  if (isHidden(shown.parts, total.parts)) return null
  return (
    <Section id="parts" title="Parts" table="parts" shown={shown.parts} total={total.parts}>
      {total.parts === 0 ? (
        <EmptyLine>No parts yet.</EmptyLine>
      ) : (
        <div className={styles.blocks} style={{ '--signals': `${signals.length * 40}px` } as CSSProperties}>
          {brief.view.groups.map((g) => (
            <GroupRows key={g.key} group={g} brief={brief} keys={keys} />
          ))}
        </div>
      )}
    </Section>
  )
}

/* ----- Connections ----- */

const CONNECTION_LIMIT = 8

const renderConn = (r: ConnItem) => (
  <>
    <LeadBox changed={r.changed} yours={r.mine} planned={r.undecided} />
    <ClampText name text={r.from} className={styles.name} />
    <span className={styles.to}>
      <span className={styles.arrow}>
        <ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">to</span>
      </span>
      <ClampText name text={r.to} className={styles.name} />
    </span>
    <ClampText text={r.label} className={styles.summary} />
  </>
)

export function ConnectionsSection({ brief, keys }: ListProps) {
  const page = usePage()
  const layer = useAppStore((s) => s.layer)
  const rows = brief.view.connections
  const { total } = brief.base
  const { shown, filtered } = brief.view
  // A row that is picked, or that the filter asks for, is never behind the cap.
  const capped = !filtered && isCapped(rows.length, CONNECTION_LIMIT)
  const open = page.isMore('connections') || rows.slice(CONNECTION_LIMIT).some((r) => page.isPicked(r.key))
  // The rows behind "Show all" are in the page for find in page, but the first draw does not wait for them: they follow it.
  const [behind, setBehind] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setBehind(true), 60)
    return () => window.clearTimeout(timer)
  }, [])
  if (shown.connections === 0) return null
  const { between } = page
  return (
    <Section id="connections" title="Connections" table="connections" shown={shown.connections} total={total.connections}>
      <div>
        {between && layer && (
          <p
            className={styles.empty}
            data-between=""
          >{`Between ${endName(brief.base.board, layer.proposals, between.a)} and ${endName(brief.base.board, layer.proposals, between.b)}.`}</p>
        )}
        <ul className={styles.rows} {...keys.listProps('Connections')}>
          {(capped && !open && !behind ? rows.slice(0, CONNECTION_LIMIT) : rows).map((r, i) => (
            <OpenRow
              key={r.key}
              row={r}
              picked={page.isPicked(r.key)}
              base={page.isPicked(r.key) ? brief.base : undefined}
              keys={keys}
              itemClassName={styles.item}
              className={clsx(styles.row, styles.connRow)}
              fold={capped && !open && i >= CONNECTION_LIMIT ? 'more:connections' : undefined}
              yours={r.mine}
              render={renderConn}
            />
          ))}
        </ul>
        {capped && <MoreRow open={open} total={rows.length} onClick={() => page.toggleMore('connections')} />}
      </div>
    </Section>
  )
}

/* ----- Open questions ----- */

const KIND_LEAD: Record<QuestionBlock['kind'], LucideIcon> = { question: CircleHelp, unknown: SearchX, assumption: Lightbulb }

const renderQuestion = (r: QuestionItem) => (
  <>
    <LeadBox />
    <span className={styles.prose}>
      <span data-name="" dir="auto">
        {r.text}
      </span>
      {r.about && <span className={styles.about2}>{r.about}</span>}
    </span>
  </>
)

export function OpenSection({ brief, keys }: ListProps) {
  const page = usePage()
  const { total } = brief.base
  const { shown } = brief.view
  if (shown.questions === 0) return null
  return (
    <Section id="open" title="Open questions" table="questions" shown={shown.questions} total={total.questions}>
      <div className={styles.blocks}>
        {brief.view.questions.map((g) => {
          const closed = page.isClosed(g.key)
          const Icon = KIND_LEAD[g.kind]
          return (
            <section key={g.key} className={styles.block} aria-label={g.label}>
              <BlockHead
                hook={g.key}
                lead={<Icon size={14} strokeWidth={1.5} />}
                label={g.label}
                count={g.rows.length}
                open={!closed}
                fixed={page.filtering}
                onToggle={() => page.toggleGroup(g.key)}
              />
              <Fold fold={`group:${g.key}`} folded={closed}>
                <ul className={styles.rows} {...keys.listProps(g.label)}>
                  {g.rows.map((r) => (
                    <OpenRow
                      key={r.key}
                      row={r}
                      picked={page.isPicked(r.key)}
                      base={page.isPicked(r.key) ? brief.base : undefined}
                      keys={keys}
                      itemClassName={styles.item}
                      className={clsx(styles.row, styles.proseRow)}
                      render={renderQuestion}
                    />
                  ))}
                </ul>
              </Fold>
            </section>
          )
        })}
      </div>
    </Section>
  )
}

/* ----- Yours ----- */

const renderYours = (r: YoursItem) => (
  <>
    <LeadBox glyph={<KindGlyph icon={r.icon} className={styles.mine} />} />
    <ClampText name text={r.text} className={styles.name} />
    <ClampText text={r.where} className={styles.summary} />
    <span className={styles.state} style={stateTextColor(r.state)} title={r.reason}>
      <StatusGlyph state={r.state} withWord />
      <CutText text={r.stateWord} />
    </span>
  </>
)

export function YoursSection({ brief, keys }: ListProps) {
  const page = usePage()
  const { total } = brief.base
  const { shown, filtered } = brief.view
  if (shown.yours === 0 && (total.yours > 0 || filtered)) return null
  return (
    <Section id="yours" title="Yours" table="yours" shown={shown.yours} total={total.yours}>
      {total.yours === 0 ? (
        <EmptyLine>Nothing of yours yet. Select a part and press C to add a note.</EmptyLine>
      ) : (
        <div>
          <ul className={styles.rows} {...keys.listProps('Yours')}>
            {brief.view.yours.map((r) => (
              <OpenRow
                key={r.key}
                row={r}
                picked={page.isPicked(r.key)}
                base={page.isPicked(r.key) ? brief.base : undefined}
                keys={keys}
                itemClassName={styles.item}
                className={clsx(styles.row, styles.yoursRow)}
                render={renderYours}
              />
            ))}
          </ul>
        </div>
      )}
    </Section>
  )
}

/* ----- Scope ----- */

/** What the board covers and does not, each folded to its head until it is asked for. */
export function ScopeSection({ brief }: { brief: Brief }) {
  const { isMore, toggleMore } = usePage()
  const { covers, excludes } = brief.base.scope
  if (covers.length + excludes.length === 0) return null
  const list = (items: readonly string[], Icon: LucideIcon, word: string) =>
    items.map((text, i) => (
      <li key={`${word}${i}`} className={styles.item}>
        <div className={clsx(styles.row, styles.proseRow)}>
          <span className={styles.lead}>
            <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
          </span>
          <span className={styles.prose} dir="auto">
            {text}
          </span>
        </div>
      </li>
    ))
  const block = (id: string, label: string, items: readonly string[], Icon: LucideIcon) => {
    if (items.length === 0) return null
    const open = isMore(id)
    return (
      <section className={styles.block} aria-label={label} data-scope={id}>
        <h3 className={styles.headItem}>
          <button type="button" className={clsx(SELECTABLE, styles.row, styles.head)} aria-expanded={open} onClick={() => toggleMore(id)}>
            <span className={styles.lead} aria-hidden="true">
              <Icon size={14} strokeWidth={1.5} />
            </span>
            <span className={styles.headName}>
              <span>{label}</span>
              <span className={styles.headCount}>{items.length}</span>
            </span>
            <ChevronDown className={styles.chevron} size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </h3>
        <Fold fold={`more:${id}`} folded={!open}>
          <ul className={styles.rows}>{list(items, Icon, id)}</ul>
        </Fold>
      </section>
    )
  }
  return (
    <Section id="scope" title="Scope">
      <div className={styles.blocks}>
        {block('covers', 'Covers', covers, Check)}
        {block('excludes', 'Does not cover', excludes, Minus)}
      </div>
    </Section>
  )
}

/** "Revision 4, last sent Dec 2, watching <folder>", the last line of the page. */
export function Footer({ brief }: { brief: Brief }) {
  const watched = useWatched()
  const { facts } = brief.base
  const bits = [`Revision ${facts.revision}`, facts.lastSent ? `last sent ${facts.lastSent}` : 'not sent yet']
  return (
    <p className={styles.footer}>
      {bits.join(', ')}
      {watched !== undefined && (
        <>
          {', watching '}
          <WatchedPath folder={watched} />
        </>
      )}
    </p>
  )
}
