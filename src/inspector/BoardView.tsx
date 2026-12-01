import { clsx } from 'clsx'
import { CircleHelp, type LucideIcon } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { Tip } from '../app/Tip'
import { WatchBadge } from '../app/WatchBadge'
import { useUi, useUiApi } from '../app/ui'
import { hueOf } from '../board/hue'
import type { Board } from '../board/schema'
import { useCommands } from '../commands/context'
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

const MARK_WORD = { stroke: 'Drawing', rect: 'Rectangle', ellipse: 'Ellipse', arrow: 'Arrow', text: 'Text', sticky: 'Sticky note' } as const

interface YoursRow {
  key: string
  icon: LucideIcon
  text: string
  where: string
  state: ItemState
  select: Selection
}

/** Everything the user made, newest last, as one list. */
function yoursRows(board: Board, layer: Layer): YoursRow[] {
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
  for (const m of layer.marks) {
    const text = m.kind === 'text' || m.kind === 'sticky' ? m.text || MARK_WORD[m.kind] : (m.note ?? MARK_WORD[m.kind])
    rows.push({
      key: m.id,
      icon: itemIcon({ type: 'mark', item: m }),
      text,
      where: MARK_WORD[m.kind],
      state: itemState(board, layer, { type: 'mark', item: m }),
      select: { type: 'mark', id: m.id },
    })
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
  return rows
}

function Yours({ board, layer }: { board: Board; layer: Layer }) {
  const { choose } = usePanel()
  const [all, setAll] = useState(false)
  const rows = yoursRows(board, layer)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, YOURS_SHOWN)
  return (
    <Group name="yours" title="Yours" count={rows.length}>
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
                <Tip label={STATE_WORD[row.state]}>
                  <span className={styles.rowEnd}>
                    <StatusGlyph state={row.state} />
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
  // The Overview page beside the sidebar shows the same list, so only one of them keeps the landmark.
  // Redesign task O2 takes Start here off the page: delete this check and the `useUi` import with it.
  const onOverview = useUi((u) => u.view === 'overview')
  const count = startHereCount(board)
  if (count === 0 || onOverview) return null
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
          const label = g.key === 'other' && board.groups.length > 0 ? 'Ungrouped' : g.label
          return (
            <div key={g.key} className={styles.outlineGroup} data-yours={g.yours || undefined}>
              <div className={styles.outlineHead}>
                <span className={styles.swatch} data-hue={at >= 0 ? hueOf(at) : undefined} aria-hidden="true" />
                <span className={styles.outlineLabel}>{label}</span>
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
  // The Overview page beside the sidebar shows the scope in its rail, so only one of them keeps the landmark.
  // Redesign task O2 takes the rail off the page: delete this check and the `useUi` read with it.
  const onOverview = useUi((u) => u.view === 'overview')
  if ((includes.length === 0 && excludes.length === 0) || onOverview) return null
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
