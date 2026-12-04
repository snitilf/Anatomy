import { clsx } from 'clsx'
import { Search, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import buttons from '../app/buttons.module.css'
import { Kbd } from '../app/Kbd'
import type { BriefBase } from './brief'
import { isGoalClamped, plural } from './model'
import styles from './Overview.module.css'
import { usePage } from './pageState'
import { PILL } from './classes'
import type { RowActions } from './actions'

/**
 * The filter field: a search glyph, the placeholder "Filter", the `/` keycap while it is empty, a clear button while it holds text.
 * It reads and writes the one query of the page. Escape clears it, and then leaves it: focus goes to the first row, or to the page.
 * The hook for the `/` key and the checks is `[data-overview-filter]`.
 */
export function FilterField({ className }: { className?: string | undefined }) {
  const { query, setQuery } = usePage()
  const input = useRef<HTMLInputElement>(null)
  return (
    <label className={clsx(styles.filter, className)}>
      <Search className={styles.filterGlyph} size={14} strokeWidth={1.5} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        name="filter"
        data-overview-filter=""
        placeholder="Filter"
        aria-label="Filter"
        aria-keyshortcuts="/"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          if (query !== '') setQuery('')
          else {
            // Leaving the field must not drop focus on the body, where the keys of the page no longer reach.
            const field = event.currentTarget
            const root = field.closest<HTMLElement>('[data-overview-page]')
            field.blur()
            const row = [...(root?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find((el) => el.getClientRects().length > 0)
            ;(row ?? root)?.focus()
          }
        }}
      />
      {query === '' ? (
        <Kbd className={styles.filterKey}>/</Kbd>
      ) : (
        <button
          type="button"
          className={styles.filterClear}
          aria-label="Clear"
          onClick={() => {
            setQuery('')
            input.current?.focus()
          }}
        >
          <X size={12} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </label>
  )
}

/** The goal, cut to `lines` lines. "Show more" and "Show less" appear only when the cut hides at least a line. */
export function Goal({ text, lines = 2, className }: { text: string; lines?: number; className?: string | undefined }) {
  const { isMore, toggleMore } = usePage()
  const open = isMore('goal')
  const el = useRef<HTMLParagraphElement>(null)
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
  }, [text, open, lines])
  return (
    <div className={className}>
      <p ref={el} className={styles.goal} data-open={open || undefined} style={{ '--lines': lines } as CSSProperties}>
        {text}
      </p>
      {(long || open) && (
        <button
          type="button"
          className={clsx(buttons.button, buttons.link, buttons.small, styles.moreLink)}
          aria-expanded={open}
          onClick={() => toggleMore('goal')}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

/** A quiet line of text, such as an empty state. With `action`, a link button follows it. */
export function EmptyLine({ children, action }: { children: ReactNode; action?: { label: string; onClick: () => void } }) {
  return (
    <p className={styles.empty}>
      <span>{children}</span>
      {action && (
        <button type="button" className={clsx(buttons.button, buttons.link, buttons.small)} onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </p>
  )
}

/** "Nothing matches "<query>"." with a Clear filter button that ends the query, the undecided toggle and the pair. */
export function NoMatchLine() {
  const { query, setQuery, setUndecided, setBetween } = usePage()
  const trimmed = query.trim()
  // A very long query is cut in the line, so the line stays one or two lines and never widens the page.
  const letters = Array.from(trimmed)
  const q = letters.length > 48 ? `${letters.slice(0, 48).join('')}…` : trimmed
  return (
    <EmptyLine
      action={{
        label: 'Clear filter',
        onClick: () => {
          setQuery('')
          setUndecided(false)
          setBetween(undefined)
        },
      }}
    >
      {q !== '' ? `Nothing matches "${q}".` : 'Nothing matches the filter.'}
    </EmptyLine>
  )
}

/** The one pill of the page, at the right of the title: it opens the review of the revision when something waits. */
export function PillAction({ base, actions }: { base: BriefBase; actions: RowActions }) {
  const { needs } = base
  if (!needs.review) return null
  return (
    <button type="button" className={clsx(PILL, styles.pillAction)} data-pill="review" onClick={() => actions.openReview(needs.reviewGroup)}>
      {needs.changed > 0 ? `Review ${plural(needs.changed, 'change', 'changes')}` : 'Review changes'}
    </button>
  )
}
