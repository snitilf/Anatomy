import { clsx } from 'clsx'
import { CircleHelp, type LucideIcon } from 'lucide-react'
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { GroupMarker } from '../app/GroupMarker'
import { markerTarget } from '../app/markerTarget'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { Tip } from '../app/Tip'
import { WatchBadge } from '../app/WatchBadge'
import { useUi, useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { CameraSlotContext } from '../canvas/cameraContext'
import { useCommands } from '../commands/context'
import { previewFeedback } from '../feedback/build'
import { SKIP_REASON_TEXT } from '../feedback/summary'
import type { SkipReason } from '../feedback/types'
import { MARK_WORDS, markTitle } from '../layer/markWords'
import type { Layer } from '../layer/model'
import { StatusGlyph } from '../status/StatusGlyph'
import { StatusKey } from '../status/StatusKey'
import { itemState, STATE_WORD, type ItemState } from '../status/state'
import { targetName } from '../notes/targets'
import { StartHere } from '../overview/StartHere'
import { isGoalClamped, partGroups, rowSlots, startHereCount } from '../overview/model'
import { LESSON_IDS } from '../lessons/catalog'
import { Group, Heading, Prop, Props, SubHead } from './bits'
import { itemIcon } from './itemGlyph'
import { partName, shortDate } from './names'
import { NotesSection } from './notes'
import { RevisionChange } from './RevisionChange'
import { spotOf, spotProps } from './spotlight'
import { usePanel } from './panelContext'
import type { Selection } from '../app/state'
import styles from './view.module.css'

const YOURS_SHOWN = 5
const LESSON_SET: ReadonlySet<string> = new Set(LESSON_IDS)

interface YoursRow {
  key: string
  icon: LucideIcon
  text: string
  where: string
  state: ItemState
  /** Why a send leaves the item out, for the tooltip of its glyph. Set only when the state is `skipped`. */
  reason?: string
  select: Selection
}

/** Everything the user made, newest last, as one list. A mark that a send leaves out comes after the others. */
function yoursRows(board: Board, layer: Layer, skipped: ReadonlyMap<string, SkipReason>): YoursRow[] {
  const leftOut = new Set(skipped.keys())
  const name = (id: string) => partName(board, id, layer.proposals) ?? id
  const rows: YoursRow[] = []
  for (const n of layer.notes) {
    const select: Selection = n.target.type === 'board' ? { type: 'board' } : { type: n.target.type, id: n.target.id }
    rows.push({
      key: n.id,
      icon: itemIcon({ type: 'note', item: n }),
      text: n.text,
      where: targetName(board, n.target),
      state: itemState(board, layer, { type: 'note', item: n }),
      select,
    })
  }
  for (const l of layer.links) {
    rows.push({
      key: l.id,
      icon: itemIcon({ type: 'link', item: l }),
      text: l.label || 'Link',
      where: `${name(l.from)} to ${name(l.to)}`,
      state: itemState(board, layer, { type: 'link', item: l }),
      select: { type: 'link', id: l.id },
    })
  }
  for (const p of layer.proposals) {
    rows.push({
      key: p.id,
      icon: itemIcon({ type: 'proposal', item: p }),
      text: p.label,
      where: 'New part',
      state: itemState(board, layer, { type: 'proposal', item: p }),
      select: { type: 'proposal', id: p.id },
    })
  }
  const out: YoursRow[] = []
  for (const m of layer.marks) {
    const state = itemState(board, layer, { type: 'mark', item: m }, leftOut)
    const reason = skipped.get(m.id)
    const row: YoursRow = {
      key: m.id,
      icon: itemIcon({ type: 'mark', item: m }),
      text: markTitle(m),
      where: state === 'skipped' ? STATE_WORD.skipped : MARK_WORDS[m.kind],
      state,
      select: { type: 'mark', id: m.id },
    }
    if (state === 'skipped' && reason) row.reason = SKIP_REASON_TEXT[reason]
    ;(state === 'skipped' ? out : rows).push(row)
  }
  for (const e of layer.reconnects) {
    const r = board.relationships.find((x) => x.id === e.relationshipId)
    if (r)
      rows.push({
        key: e.id,
        icon: itemIcon({ type: 'reconnect', item: e }),
        text: r.label,
        where: 'Moved connection',
        state: itemState(board, layer, { type: 'reconnect', item: e }),
        select: { type: 'relationship', id: r.id },
      })
  }
  return [...rows, ...out]
}

function Yours({ board, layer }: { board: Board; layer: Layer }) {
  const { choose } = usePanel()
  const [all, setAll] = useState(false)
  const camera = useContext(CameraSlotContext)
  const rows = useMemo(() => {
    const skipped = new Map(previewFeedback(board, layer, camera.get()?.scene()).skipped.map((s) => [s.id, s.reason]))
    return yoursRows(board, layer, skipped)
  }, [board, layer, camera])
  if (rows.length === 0) return null
  const counted = rows.filter((r) => r.state !== 'skipped').length
  const shown = all ? rows : rows.slice(0, YOURS_SHOWN)
  return (
    <Group name="yours" title="Yours" count={counted}>
      <ul className={styles.rows}>
        {shown.map((row) => {
          const Icon = row.icon
          return (
            <li key={row.key} {...spotProps(spotOf(row.select))}>
              <button type="button" className={clsx(rowsCss.row, rowsCss.sm, rowsCss.yours, styles.yoursRow)} onClick={() => choose(row.select)}>
                <Icon className={styles.yoursIcon} size={14} strokeWidth={1.5} aria-hidden="true" />
                <span className={styles.rowMain}>
                  <span className={styles.rowTitle}>{row.text}</span>
                  {row.where !== row.text && <span className={styles.rowMeta}>{row.where}</span>}
                </span>
                <Tip label={row.reason || STATE_WORD[row.state]}>
                  <span className={styles.rowEnd}>
                    {/* A left out row says it in its second line, so the glyph does not repeat it to a screen reader. */}
                    <StatusGlyph state={row.state} withWord={row.state === 'skipped'} />
                  </span>
                </Tip>
              </button>
            </li>
          )
        })}
      </ul>
      <div className={styles.foot}>
        {rows.length > YOURS_SHOWN && (
          <button type="button" className={clsx(buttons.button, buttons.link, buttons.small, styles.more)} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show less' : `Show all ${rows.length}`}
          </button>
        )}
        <StatusKey />
      </div>
    </Group>
  )
}

function StartHereSection({ board }: { board: Board }) {
  const { context } = useCommands()
  const ui = useUiApi()
  const count = startHereCount(board)
  if (count === 0) return null
  return (
    <Group name="start-here" title="Start here" count={count}>
      <StartHere
        board={board}
        compact
        limit={5}
        listClassName={styles.bleed}
        onPlay={(id) => context().shell.playWalkthrough(id)}
        onOpenLesson={(lessonId, partId) => ui.openLesson(lessonId, partId)}
      />
    </Group>
  )
}

/** The goal, cut to three lines with a button for the rest when the cut hides at least a line. */
function Goal({ text }: { text: string }) {
  const el = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  useLayoutEffect(() => {
    const p = el.current
    if (!p || open) return
    const check = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(p).lineHeight) || 20
      setLong(isGoalClamped(p.scrollHeight, p.clientHeight, lineHeight))
    }
    check()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(p)
    return () => ro.disconnect()
  }, [text, open])
  return (
    <>
      <p ref={el} className={styles.goal} data-open={open || undefined}>
        {text}
      </p>
      {(long || open) && (
        <button type="button" className={clsx(buttons.button, buttons.link, buttons.small, styles.more)} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  )
}

/** Every part, under its group: a navigator. A click selects the part, and the map centers it. */
function Outline({ board, layer }: { board: Board; layer: Layer }) {
  const { choose } = usePanel()
  const groups = useMemo(() => partGroups(board, layer, LESSON_SET), [board, layer])
  const total = groups.reduce((n, g) => n + g.rows.length, 0)
  if (total === 0) return null
  return (
    <Group name="outline" title="Parts" count={total}>
      <div className={styles.outline}>
        {groups.map((g) => {
          const at = board.groups.findIndex((x) => x.id === g.key)
          return (
            <div key={g.key} className={styles.outlineGroup} data-yours={g.yours || undefined}>
              <div className={styles.outlineHead}>
                <GroupMarker target={markerTarget(g, at)} />
                <span className={styles.outlineLabel}>{g.label}</span>
                <span className={styles.outlineCount}>{g.rows.length}</span>
              </div>
              <ul className={styles.rows}>
                {g.rows.map((r) => {
                  const slots = rowSlots(r)
                  const select: Selection = { type: r.type, id: r.id }
                  return (
                    <li key={r.id} {...spotProps(spotOf(select))}>
                      <button
                        type="button"
                        className={clsx(rowsCss.row, rowsCss.sm, r.type === 'proposal' && rowsCss.yours, styles.outlineRow)}
                        onClick={() => choose(select)}
                      >
                        <span className={styles.outlineName}>{r.label}</span>
                        {slots.open !== undefined && (
                          <span className={styles.signal}>
                            <CircleHelp size={12} strokeWidth={1.5} aria-hidden="true" />
                            {slots.open}
                            <span className="sr-only">{slots.open === 1 ? 'open item' : 'open items'}</span>
                          </span>
                        )}
                        {slots.yours && (
                          <span className={styles.signal}>
                            <StatusGlyph state={slots.yours.state} />
                            {slots.yours.count}
                            <span className="sr-only">{slots.yours.count === 1 ? 'note of yours' : 'notes of yours'}</span>
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>
    </Group>
  )
}

function ScopeSection({ board }: { board: Board }) {
  const { includes, excludes } = board.scope
  if (includes.length === 0 && excludes.length === 0) return null
  return (
    <Group name="scope" title="Scope">
      <div className={styles.scope}>
        {includes.length > 0 && (
          <div>
            <SubHead>Covers</SubHead>
            <ul className={styles.bullets} role="list">
              {includes.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        )}
        {excludes.length > 0 && (
          <div>
            <SubHead>Does not cover</SubHead>
            <ul className={styles.bullets} role="list">
              {excludes.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Group>
  )
}

/**
 * What the sidebar shows with nothing selected: the board's facts, a way into each part, the scope, then what the user made.
 * On the Overview the page beside it already shows the title, the goal, the facts and every part, so those stay out.
 */
export function BoardView({ board }: { board: Board }) {
  const { layer } = useAppStore(useShallow((s) => ({ layer: s.layer })))
  const overview = useUi((u) => u.view === 'overview')
  const groups = board.groups.filter((g) => board.components.some((c) => c.group === g.id)).length
  const lastSent = layer?.sent
  return (
    <div className={styles.view}>
      {overview ? (
        // The page beside the sidebar shows the title. The heading stays for screen readers and for focus, which the drawer moves to it.
        <div className="sr-only">
          <Heading>{board.title}</Heading>
        </div>
      ) : (
        <div className={styles.head}>
          <Heading>{board.title}</Heading>
          <Goal text={board.goal} />
          <Props>
            <Prop label="Revision">{board.revision}</Prop>
            <Prop label="Parts">{groups > 0 ? `${board.components.length} in ${groups} ${groups === 1 ? 'group' : 'groups'}` : board.components.length}</Prop>
            <Prop label="Connections">{board.relationships.length}</Prop>
            <Prop label="Last sent">{lastSent ? `${shortDate(lastSent.at)}, revision ${lastSent.baseRevision}` : 'Not sent yet'}</Prop>
          </Props>
          <WatchBadge className={styles.watching} />
        </div>
      )}
      <RevisionChange target={{ type: 'board' }} />
      <StartHereSection board={board} />
      {layer && !overview && <Outline board={board} layer={layer} />}
      <ScopeSection board={board} />
      {layer && <Yours board={board} layer={layer} />}
      <NotesSection target={{ type: 'board' }} />
    </div>
  )
}
