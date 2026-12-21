import { clsx } from 'clsx'
import { ChevronRight, X, type LucideIcon } from 'lucide-react'
import { Fragment, useId, useState, type ReactNode } from 'react'
import buttons from '../app/buttons.module.css'
import { Excerpt, Fold, MoreButton } from '../app/Fold'
import { ITEM_LABEL } from '../app/labels'
import { SourceNote } from '../app/SourceNote'
import type { BoardItem, Source } from '../board/schema'
import { Markdown, plainText } from '../text/markdown'
import { explanationCut, type CutBlock } from './explanationClamp'
import { useGroup } from './hooks'
import { usePanel } from './panelContext'
import styles from './view.module.css'

/**
 * The title of a view, and beside it the way out of a view that is not the first. Focus moves to the title when the view
 * changes from inside the panel.
 */
export function Heading({ children, icon: Icon }: { children: ReactNode; icon?: LucideIcon | undefined }) {
  const { headingRef, back } = usePanel()
  const heading = (
    <h2 className={styles.title} tabIndex={-1} ref={headingRef}>
      {children}
    </h2>
  )
  const title = Icon ? (
    <div className={styles.titleRow}>
      <Icon className={styles.titleIcon} size={14} strokeWidth={1.5} aria-hidden="true" />
      {heading}
    </div>
  ) : (
    heading
  )
  if (!back) return title
  return (
    <div className={styles.titleBar}>
      {title}
      <button
        type="button"
        className={clsx(buttons.button, buttons.quiet, buttons.large, buttons.icon, styles.close)}
        aria-label={back.label}
        onClick={back.go}
      >
        <X size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  )
}

/** Label and value rows under the title. */
export function Props({ children }: { children: ReactNode }) {
  return <dl className={styles.props}>{children}</dl>
}

export function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.prop}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/**
 * A collapsible section of the panel: the heading is a disclosure (13/20 semibold, count in the quiet color, a chevron that
 * turns), the body a Fold, and an optional action button beside the heading.
 */
export function Group({
  name,
  title,
  count,
  defaultOpen = true,
  forceOpen = false,
  label,
  action,
  children,
}: {
  name: string
  title: string
  count?: number | undefined
  defaultOpen?: boolean
  forceOpen?: boolean
  label?: string
  action?: ReactNode
  children: ReactNode
}) {
  const [stored, toggle] = useGroup(name, defaultOpen)
  const titleId = useId()
  const open = stored || forceOpen
  return (
    <section className={styles.group} aria-label={label ?? title}>
      <div className={styles.groupBar}>
        {/* The heading is named by its title alone; the count stays in the toggle's name, where it is read with the state. */}
        <h3 className={styles.groupHead} aria-labelledby={titleId}>
          <button type="button" className={styles.groupToggle} aria-expanded={open} onClick={toggle}>
            <span id={titleId} className={styles.groupTitle}>
              {title}
            </span>
            {count !== undefined && <span className={styles.count}>{count}</span>}
            <ChevronRight className={styles.chevron} size={12} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </h3>
        {action && <div className={styles.groupAction}>{action}</div>}
      </div>
      <Fold open={open}>
        <div className={styles.groupBody}>{children}</div>
      </Fold>
    </section>
  )
}

/** A small heading inside a group. Its count is shown, not read: the list under it says how many it holds. */
export function SubHead({ children, count }: { children: ReactNode; count?: number | undefined }) {
  return (
    <h4 className={styles.subHead}>
      {children}
      {count !== undefined && (
        <span className={styles.count} aria-hidden="true">
          {count}
        </span>
      )}
    </h4>
  )
}

/**
 * Names joined in a sentence: "a, b and c". Each item sits in one no-wrap span with the separator after it, so a line can
 * only break after a separator, never before one, and a name that is long by itself still wraps inside its own span.
 * With `limit`, a longer list shows that many and a button for the rest.
 */
export function Joined<T>({
  items,
  keyOf,
  render,
  limit = Infinity,
}: {
  items: readonly T[]
  keyOf: (item: T) => string
  render: (item: T) => ReactNode
  limit?: number
}) {
  const [open, setOpen] = useState(false)
  const cut = items.length > limit + 1
  const clamped = cut && !open
  const shown = clamped ? items.slice(0, limit) : items
  return (
    <>
      <span>
        {shown.map((item, i) => {
          const last = i === shown.length - 1
          // The space after a separator stays outside the no-wrap span: it is the one place a line may break.
          const sep = last ? '' : i === shown.length - 2 && !clamped ? ' and' : ','
          return (
            <Fragment key={keyOf(item)}>
              <span className={styles.joined}>
                <span className={styles.joinedItem}>{render(item)}</span>
                {sep}
              </span>
              {last ? '' : ' '}
            </Fragment>
          )
        })}
      </span>
      {cut && <MoreButton open={open} more={`Show ${items.length - limit} more`} onClick={() => setOpen(!open)} />}
    </>
  )
}

/** A part's name as an inline link button that selects it. A part that is gone is struck through. */
export function PartLink({ id, name }: { id: string; name: string | undefined }) {
  const { choose } = usePanel()
  if (name === undefined) return <span className={styles.gone}>{id}</span>
  return (
    <button type="button" className={styles.partLink} onClick={() => choose({ type: 'component', id })}>
      <span className={styles.partName}>{name}</span>
    </button>
  )
}

/** A part named as a property's value. It goes to the part. */
export function GoToPart({ id, name }: { id: string; name: string }) {
  const { choose } = usePanel()
  return (
    <button
      type="button"
      className={clsx(buttons.button, buttons.quiet, buttons.small, styles.partValue)}
      aria-label={`Go to ${name}`}
      title={`Go to ${name}`}
      onClick={() => choose({ type: 'component', id })}
    >
      <span className={styles.clip}>{name}</span>
    </button>
  )
}

/** Where a part or connection comes from, whatever the source is, so it is always shown. */
export function SourceLine({ source, className }: { source: Source; className?: string | undefined }) {
  return <SourceNote kind={source.kind} className={clsx(styles.source, className)} />
}

/** The px of the explanation to keep when it is cut: between blocks, so a cut never splits a list item. Null for no cut. */
function measureExplanation(body: HTMLElement): number | null {
  const container = body.firstElementChild
  if (!(container instanceof HTMLElement)) return null
  const origin = container.getBoundingClientRect().top
  const blocks: CutBlock[] = []
  for (const child of Array.from(container.children)) {
    const tag = child.tagName
    if (tag === 'UL' || tag === 'OL') {
      for (const item of Array.from(child.children)) {
        const rect = item.getBoundingClientRect()
        if (rect.height > 0) blocks.push({ top: rect.top - origin, bottom: rect.bottom - origin, splittable: false })
      }
    } else {
      const rect = child.getBoundingClientRect()
      if (rect.height > 0) blocks.push({ top: rect.top - origin, bottom: rect.bottom - origin, splittable: tag === 'P' })
    }
  }
  const parsedLine = parseFloat(getComputedStyle(container).lineHeight)
  const lineHeight = Number.isFinite(parsedLine) && parsedLine > 0 ? parsedLine : 20
  return explanationCut(container.scrollHeight, blocks, { lineHeight })
}

/** The explanation, uncut up to 320 px, then cut cleanly between blocks when at least 40 px is hidden. */
export function Explanation({ source, extra }: { source: string; extra?: ReactNode }) {
  return (
    <Group name="explanation" title="Explanation">
      {source !== '' && (
        <Excerpt key={source} measure={measureExplanation}>
          <Markdown source={source} className={styles.prose ?? ''} />
        </Excerpt>
      )}
      {extra}
    </Group>
  )
}

/** Assumptions, unknowns, and questions, each with its kind above the text. */
export function OpenItems({ items }: { items: readonly BoardItem[] }) {
  if (items.length === 0) return null
  return (
    <Group name="open-items" title="Open items" count={items.length}>
      <ul className={styles.items}>
        {items.map((item) => (
          <li key={item.id}>
            <span className={styles.itemKind}>{ITEM_LABEL[item.kind]}</span>
            {plainText(item.text)}
          </li>
        ))}
      </ul>
    </Group>
  )
}

/** What the source cites. The app does not check any of it, so it starts closed. */
export function Cited({ source }: { source: Source }) {
  if (source.references.length === 0) return null
  return (
    <Group name="cited" title="Cited, not checked" count={source.references.length} defaultOpen={false}>
      <ul className={styles.refs}>
        {source.references.map((r, i) => (
          <li key={i}>
            <span>{r.label}</span>
            {r.path && <code className={styles.path}>{r.path}</code>}
            {r.note && <span className={styles.refNote}>{r.note}</span>}
          </li>
        ))}
      </ul>
    </Group>
  )
}

/** A destructive action at the end of a view: plain words in the danger color. */
export function DangerButton({ icon: Icon, onClick, children }: { icon: LucideIcon; onClick: () => void; children: ReactNode }) {
  return (
    <div className={styles.dangerRow}>
      <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small, styles.danger)} onClick={onClick}>
        <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
        {children}
      </button>
    </div>
  )
}
