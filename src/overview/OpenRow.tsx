import { clsx } from 'clsx'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { memo, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Kbd } from '../app/Kbd'
import { useAppStore } from '../app/store'
import type { BriefBase, ConnItem, PartItem, QuestionItem, YoursItem } from './brief'
import { CutText, KindGlyph } from './cells'
import { useFolded } from './fold'
import { DOUBLE_CLICK } from './scroll'
import { QUIET_BUTTON, SELECTABLE } from './classes'
import detail from './Detail.module.css'
import type { RowKeys } from './useRowKeys'

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className={detail.block}>
      <h4 className={detail.label}>{label}</h4>
      <ul className={detail.lines}>{children}</ul>
    </section>
  )
}

/** One connection of a part: an arrow out or in, the other part, and what the connection carries. */
function FlowLine({ conn, partId }: { conn: ConnItem; partId: string }) {
  const out = conn.fromId === partId
  const Arrow = out ? ArrowRight : ArrowLeft
  return (
    <li className={clsx(detail.line, detail.flow)} data-flow={out ? 'out' : 'in'}>
      <span>
        <Arrow size={14} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">{out ? 'To' : 'From'}</span>
      </span>
      <CutText text={out ? conn.to : conn.from} className={detail.strong} />
      <span className={detail.text} dir="auto">
        {conn.label}
      </span>
    </li>
  )
}

/** The quiet buttons at the end of an open row. A row about the whole board has no place on the map. */
function Actions({ row, keys }: { row: OpenRowRef; keys: RowKeys }) {
  if (row.target.type === 'board') return null
  return (
    <div className={detail.actions}>
      <button type="button" className={QUIET_BUTTON} onClick={() => keys.actions.openOnMap(row)}>
        Open on map
        <Kbd>Enter</Kbd>
      </button>
      <button type="button" className={QUIET_BUTTON} onClick={() => keys.actions.openDetails()}>
        Details
        <Kbd>]</Kbd>
      </button>
    </div>
  )
}

const NO_ABOUT = { conns: [], questions: [], yours: [] } as const

function PartDetail({ row, base }: { row: PartItem; base: BriefBase }) {
  const about = base.byPart.get(row.id) ?? NO_ABOUT
  const out = about.conns.filter((c) => c.fromId === row.id)
  const into = about.conns.filter((c) => c.fromId !== row.id)
  return (
    <>
      {row.summary !== '' && (
        <p className={detail.prose} dir="auto">
          {row.summary}
        </p>
      )}
      {about.conns.length > 0 && (
        <Block label="Connections">
          {[...out, ...into].map((c) => (
            <FlowLine key={c.key} conn={c} partId={row.id} />
          ))}
        </Block>
      )}
      {about.questions.length > 0 && (
        <Block label="Open questions">
          {about.questions.map((q) => (
            <li key={q.key} className={detail.line}>
              <KindGlyph kind={q.kind} />
              <span className={detail.text} dir="auto">
                {q.text}
              </span>
            </li>
          ))}
        </Block>
      )}
      {about.yours.length > 0 && (
        <Block label="Yours">
          {about.yours.map((y) => (
            <li key={y.key} className={detail.line}>
              <KindGlyph icon={y.icon} className={detail.mine} />
              <span className={detail.text} dir="auto">
                {y.text}
              </span>
            </li>
          ))}
        </Block>
      )}
    </>
  )
}

/** The parts a connection or an open item is about, with what each one does. */
function PartLines({ ids, label }: { ids: readonly string[]; label: string }) {
  const board = useAppStore((s) => s.board)
  const parts = ids.map((id) => board?.components.find((c) => c.id === id)).filter((c) => c !== undefined)
  if (parts.length === 0) return null
  return (
    <Block label={label}>
      {parts.map((c) => (
        <li key={c.id} className={clsx(detail.line, detail.flow)}>
          <span aria-hidden="true" />
          <CutText text={c.label} className={detail.strong} />
          <span className={detail.text} dir="auto">
            {c.summary}
          </span>
        </li>
      ))}
    </Block>
  )
}

function ConnDetail({ row }: { row: ConnItem }) {
  return (
    <>
      {row.label !== '' && (
        <p className={detail.prose} dir="auto">
          {row.label}
        </p>
      )}
      <PartLines ids={[row.fromId, row.toId]} label="Parts" />
    </>
  )
}

function QuestionDetail({ row, base }: { row: QuestionItem; base: BriefBase }) {
  const t = row.target
  const conn = t.type === 'relationship' ? base.connections.find((c) => c.id === t.id) : undefined
  if (t.type === 'component') return <PartLines ids={[t.id]} label="About" />
  if (conn) return <PartLines ids={[conn.fromId, conn.toId]} label="About the connection between" />
  return <p className={detail.prose}>About the whole board.</p>
}

function YoursDetail({ row }: { row: YoursItem }) {
  return (
    <p className={detail.prose} dir="auto">
      {row.text}
    </p>
  )
}

export type OpenRowRef = PartItem | ConnItem | QuestionItem | YoursItem

function Detail({ row, keys, base }: { row: OpenRowRef; keys: RowKeys; base: BriefBase }) {
  return (
    <div className={detail.detail} data-detail="">
      {'groupKey' in row ? (
        <PartDetail row={row} base={base} />
      ) : 'fromId' in row ? (
        <ConnDetail row={row} />
      ) : 'stateWord' in row ? (
        <YoursDetail row={row} />
      ) : (
        <QuestionDetail row={row} base={base} />
      )}
      <Actions row={row} keys={keys} />
    </div>
  )
}

export interface OpenRowProps<R extends OpenRowRef> {
  row: R
  picked: boolean
  /** The page's data, for the panel. Only the picked row needs it, so the others are not drawn again when it changes. */
  base: BriefBase | undefined
  keys: RowKeys
  /** The class of the row itself. */
  className: string | undefined
  /** The class of the list item around the row and its panel. */
  itemClassName: string | undefined
  yours?: boolean | undefined
  /** Set when the row is folded away until find in page asks for it: the fold it opens, as `more:<key>`. */
  fold?: string | undefined
  /** Anything else the render reads, such as the signal columns. Kept equal by identity. */
  extra?: unknown
  /** A function defined once, outside any component. */
  render: (row: R, extra: unknown) => ReactNode
}

/** The element a page scrolls in. */
const scrollerOf = (el: HTMLElement) => el.closest<HTMLElement>('[data-overview-page]')

function OpenRowItem<R extends OpenRowRef>({ row, picked, base, keys, className, itemClassName, yours, fold, extra, render }: OpenRowProps<R>) {
  const ref = useRef<HTMLLIElement>(null)
  useFolded(ref, fold !== undefined)
  const was = useRef(picked)
  // Where the row stood when the user acted on it. Another row above may close in the same step, and the one under the pointer stays put.
  const top = useRef<number | undefined>(undefined)
  // Whether the key or the pointer opened the row.
  const byKey = useRef(false)
  const hold = (key: boolean) => {
    byKey.current = key
    top.current = ref.current?.getBoundingClientRect().top
  }
  useLayoutEffect(() => {
    const el = ref.current
    const before = top.current
    top.current = undefined
    if (!el || picked === was.current) return
    was.current = picked
    const scroller = scrollerOf(el)
    if (!scroller) return
    if (before !== undefined) scroller.scrollTop += el.getBoundingClientRect().top - before
    if (!picked) return
    // A key brings the panel into view at once. After a click the page waits out a double click, because a page that moves under the
    // pointer takes the second click away from the row.
    // A reader who has moved the page since the click, with a jump key or the wheel, keeps that place.
    const at = scroller.scrollTop
    const reveal = () => {
      if (Math.abs(scroller.scrollTop - at) > 1) return
      el.scrollIntoView({ block: 'nearest' })
    }
    if (byKey.current) reveal()
    else {
      const timer = window.setTimeout(reveal, DOUBLE_CLICK)
      return () => window.clearTimeout(timer)
    }
  }, [picked])
  return (
    <li
      ref={ref}
      className={clsx(detail.item, itemClassName)}
      data-open={picked || undefined}
      data-fold={fold}
      onClickCapture={() => hold(false)}
      onKeyDownCapture={() => hold(true)}
    >
      <div className={clsx(SELECTABLE, className)} data-yours={yours || undefined} {...keys.rowProps(row, picked)}>
        {render(row, extra)}
      </div>
      {picked && base && <Detail row={row} keys={keys} base={base} />}
    </li>
  )
}

/** A row that opens in place. It draws again only when its row, its open state or its look changes. Row objects keep their identity under a filter. */
export const OpenRow = memo(OpenRowItem) as typeof OpenRowItem
