import { clsx } from 'clsx'
import { ChevronDown } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { isGoalClamped } from '../overview/model'
import styles from './Fold.module.css'
import { lastInputWasKeyboard } from './inputMode'

type State = 'open' | 'opening' | 'closing' | 'closed'

export interface FoldProps {
  open: boolean
  /** Closed, the children stay in the page with `hidden="until-found"`, so find in page reaches them. */
  keep?: boolean | undefined
  /** Find in page reached what is kept: open the fold. */
  onFound?: (() => void) | undefined
  /** The height in px that stays in view when closed. The words do not fade then, only the height moves. */
  rest?: number | undefined
  /** Another fold closes while this one opens: the room does not wait. */
  together?: boolean | undefined
  className?: string | undefined
  children?: ReactNode
}

/**
 * Opens and closes a block in place. The outer grid moves its row from `rest` (0 closed) to the height of the child, so a
 * second click turns it round from where it is. Closed is out of reach at once (`inert`), and once it has settled the
 * children are not in the page, or with `keep` they wait behind `hidden="until-found"`.
 * Motion that a key starts does not play, and with reduced motion nothing travels (see Fold.module.css).
 */
export function Fold({ open, keep, onFound, rest, together, className, children }: FoldProps) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [last, setLast] = useState<ReactNode>(children)
  const [state, setState] = useState<State>(open ? 'open' : 'closed')
  const [was, setWas] = useState(open)
  const [still, setStill] = useState(false)
  if (open && last !== children) setLast(children)
  if (was !== open) {
    setWas(open)
    setState(open ? 'opening' : 'closing')
    setStill(lastInputWasKeyboard())
  }

  // Settled is when nothing is moving: at once with no motion, else when every animation has finished and the state has not turned round.
  useLayoutEffect(() => {
    if (state !== 'opening' && state !== 'closing') return
    const settled: State = state === 'opening' ? 'open' : 'closed'
    // Only its own two: a spinner or a nested fold inside would never let it settle.
    const moving = [outer.current, inner.current].flatMap((el) => el?.getAnimations?.() ?? [])
    if (moving.length === 0) {
      setState(settled)
      return
    }
    let live = true
    void Promise.allSettled(moving.map((a) => a.finished)).then(() => {
      if (live) setState(settled)
    })
    return () => {
      live = false
    }
  }, [state])

  // React cannot write `until-found`, so the attribute is set here, before the first paint.
  const hidden = keep === true && state === 'closed'
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    if (hidden) el.setAttribute('hidden', 'until-found')
    else el.removeAttribute('hidden')
  }, [hidden])
  useLayoutEffect(() => {
    const el = inner.current
    if (!el || !keep) return
    const found = () => onFound?.()
    el.addEventListener('beforematch', found)
    return () => el.removeEventListener('beforematch', found)
  }, [keep, onFound])

  const held = keep === true || rest !== undefined
  const drawn = held || state !== 'closed'
  return (
    <div
      ref={outer}
      className={clsx(styles.fold, className)}
      data-state={state}
      data-still={still || undefined}
      data-together={together || undefined}
      data-rest={rest === undefined ? undefined : ''}
      style={rest === undefined ? undefined : ({ '--rest': `${rest}px` } as CSSProperties)}
    >
      <div ref={inner} className={styles.inner} inert={rest === undefined && state === 'closing' ? true : undefined}>
        {drawn ? (open || held ? children : last) : null}
      </div>
    </div>
  )
}

/** The disclosure of every "Show more", "Show all N" and "Show N more": gray words, a chevron that turns, ink on hover. */
export function MoreButton({
  open,
  more,
  less = 'Show less',
  onClick,
  className,
}: {
  open: boolean
  more: string
  less?: string
  onClick: () => void
  className?: string | undefined
}) {
  return (
    <button type="button" className={clsx(styles.more, className)} aria-expanded={open} onClick={onClick}>
      {open ? less : more}
      <ChevronDown className={styles.chevron} size={12} strokeWidth={1.5} aria-hidden="true" />
    </button>
  )
}

/**
 * Text that is cut, with a MoreButton. `lines` cuts at whole lines, and only when at least one full line would be hidden.
 * `measure(el)` instead returns the px to keep, or null for no cut. Uses a Fold with a rest, so only the height moves.
 */
export function Excerpt({
  lines,
  measure,
  open: controlled,
  onToggle,
  className,
  children,
  more = 'Show more',
}: {
  lines?: number | undefined
  measure?: ((el: HTMLElement) => number | null) | undefined
  open?: boolean | undefined
  onToggle?: ((open: boolean) => void) | undefined
  className?: string | undefined
  children: ReactNode
  more?: string | undefined
}) {
  const body = useRef<HTMLDivElement>(null)
  const [own, setOwn] = useState(false)
  const [rest, setRest] = useState<number | null>(null)
  const open = controlled ?? own
  const toggle = () => {
    onToggle?.(!open)
    if (controlled === undefined) setOwn(!open)
  }
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const check = () => {
      if (measure) return setRest(measure(el))
      if (lines === undefined) return setRest(null)
      const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 20
      setRest(isGoalClamped(el.scrollHeight, lines * line, line) ? lines * line : null)
    }
    check()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [children, lines, measure])
  const cut = rest !== null
  return (
    <div className={className}>
      <Fold open={open || !cut} rest={cut ? rest : undefined}>
        <div
          ref={body}
          className={styles.body}
          data-lines={cut && lines !== undefined ? '' : undefined}
          style={lines === undefined ? undefined : ({ '--lines': lines } as CSSProperties)}
        >
          {children}
        </div>
      </Fold>
      {cut && <MoreButton open={open} more={more} onClick={toggle} />}
    </div>
  )
}

/** The first rows of a list, the rest in a Fold behind a MoreButton "Show all N". */
export function CappedList({
  rows,
  limit,
  className,
  rowsClassName,
  open: controlled,
  onToggle,
  keep,
  onFound,
  listProps,
}: {
  rows: ReactNode[]
  limit: number
  className?: string | undefined
  rowsClassName?: string | undefined
  open?: boolean | undefined
  onToggle?: ((open: boolean) => void) | undefined
  /** The rest stays in the page while closed, so find in page reaches it, and `onFound` opens it. */
  keep?: boolean | undefined
  onFound?: (() => void) | undefined
  /** Attributes of both lists, such as their name. */
  listProps?: HTMLAttributes<HTMLUListElement> | undefined
}) {
  const [own, setOwn] = useState(false)
  const open = controlled ?? own
  const capped = rows.length > limit
  const toggle = () => {
    onToggle?.(!open)
    if (controlled === undefined) setOwn(!open)
  }
  return (
    <div className={className}>
      <ul className={rowsClassName} {...listProps}>
        {capped ? rows.slice(0, limit) : rows}
      </ul>
      {capped && (
        <>
          <Fold
            open={open}
            keep={keep}
            onFound={() => {
              onFound?.()
              if (controlled === undefined) setOwn(true)
            }}
          >
            <ul className={rowsClassName} {...listProps}>
              {rows.slice(limit)}
            </ul>
          </Fold>
          <MoreButton open={open} more={`Show all ${rows.length}`} onClick={toggle} />
        </>
      )}
    </div>
  )
}
