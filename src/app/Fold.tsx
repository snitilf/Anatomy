import { CaretDown } from '../icons/icons'
import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { isGoalClamped } from './clamp'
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
  children?: ReactNode
}

/**
 * Opens and closes a block in place. The outer grid moves its row from `rest` (0 closed) to the height of the child, so a
 * second click turns it round from where it is. Closed is out of reach at once (`inert`), and once it has settled the
 * children are not in the page, or with `keep` they wait behind `hidden="until-found"`.
 * Motion that a key starts does not play, and with reduced motion nothing travels (see Fold.module.css).
 */
export function Fold({ open, keep, onFound, rest, together, children }: FoldProps) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [last, setLast] = useState<ReactNode>(children)
  const [state, setState] = useState<State>(open ? 'open' : 'closed')
  const cut = rest !== undefined
  const [was, setWas] = useState({ open, cut })
  const [still, setStill] = useState(false)
  if (open && last !== children) setLast(children)
  if (was.open !== open || was.cut !== cut) {
    setWas({ open, cut })
    if (was.cut !== cut) {
      // The text was measured, nobody opened or closed it: it is there at once.
      setState(open ? 'open' : 'closed')
      setStill(true)
    } else {
      setState(open ? 'opening' : 'closing')
      setStill(lastInputWasKeyboard())
    }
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

  // React cannot write `until-found`, so the attribute is set here, before the first paint. Find in page only looks behind it.
  const hidden = keep === true && state === 'closed'
  useLayoutEffect(() => {
    const el = inner.current
    if (!el || !hidden) return
    const found = () => onFound?.()
    el.setAttribute('hidden', 'until-found')
    el.addEventListener('beforematch', found)
    return () => {
      el.removeAttribute('hidden')
      el.removeEventListener('beforematch', found)
    }
  }, [hidden, onFound])

  const held = keep === true || cut
  const drawn = held || state !== 'closed'
  return (
    <div
      ref={outer}
      className={styles.fold}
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
export function MoreButton({ open, more, onClick }: { open: boolean; more: string; onClick: () => void }) {
  return (
    <button type="button" className={styles.more} aria-expanded={open} onClick={onClick}>
      {open ? 'Show less' : more}
      <CaretDown className={styles.chevron} size={12} />
    </button>
  )
}

/** Open or not: kept here, or by the caller when it passes `open` and `onToggle`. */
interface Toggled {
  open?: boolean | undefined
  onToggle?: (() => void) | undefined
}
function useToggled({ open, onToggle }: Toggled): [boolean, () => void] {
  const [own, setOwn] = useState(false)
  return [open ?? own, onToggle ?? (() => setOwn(!own))]
}

/**
 * Text that is cut, with a MoreButton. `lines` cuts at whole lines, and only when at least one full line would be hidden.
 * `measure(el)` instead returns the px to keep, or null for no cut. Uses a Fold with a rest, so only the height moves.
 */
export function Excerpt({
  lines,
  measure,
  more,
  className,
  children,
  ...toggled
}: Toggled & {
  lines?: number | undefined
  /** The words of the button when lines are cut, from the number of lines that are hidden. Default "Show more". */
  more?: ((hidden: number) => string) | undefined
  measure?: ((el: HTMLElement) => number | null) | undefined
  className?: string | undefined
  children: ReactNode
}) {
  const body = useRef<HTMLDivElement>(null)
  const [open, toggle] = useToggled(toggled)
  const [rest, setRest] = useState<number | null>(null)
  const [hidden, setHidden] = useState(0)
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const check = () => {
      if (measure) return setRest(measure(el))
      if (lines === undefined) return setRest(null)
      const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 20
      const clamped = isGoalClamped(el.scrollHeight, lines * line, line)
      setRest(clamped ? lines * line : null)
      setHidden(clamped ? Math.max(1, Math.round(el.scrollHeight / line) - lines) : 0)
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
      {cut && <MoreButton open={open} more={more?.(hidden) ?? 'Show more'} onClick={toggle} />}
    </div>
  )
}

/** The first rows of a list, the rest in a Fold behind a MoreButton "Show all N". One row over the limit is shown, not hidden. */
export function CappedList({
  rows,
  limit,
  keep,
  listProps,
  ...toggled
}: Toggled & {
  rows: ReactNode[]
  limit: number
  /** The rest stays in the page while closed, so find in page reaches it and opens it. */
  keep?: boolean | undefined
  /** Attributes of both lists: their class and their name. */
  listProps: HTMLAttributes<HTMLUListElement>
}) {
  const [open, toggle] = useToggled(toggled)
  // A button that hides one row takes the room the row would.
  const cut = rows.length > limit + 1
  const shown = cut ? limit : rows.length
  return (
    <div>
      <ul {...listProps}>{rows.slice(0, shown)}</ul>
      {cut && (
        <>
          <Fold open={open} keep={keep} onFound={toggle}>
            <ul {...listProps}>{rows.slice(shown)}</ul>
          </Fold>
          <MoreButton open={open} more={`Show all ${rows.length}`} onClick={toggle} />
        </>
      )}
    </div>
  )
}
