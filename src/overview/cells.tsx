import { clsx } from 'clsx'
import {
  Boxes,
  CircleDashed,
  CircleHelp,
  GraduationCap,
  Link2,
  ListTree,
  MessageSquare,
  Play,
  SearchX,
  Spline,
  SquarePlus,
  Lightbulb,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useCutTitle } from '../app/useCutTitle'
import { StatusGlyph } from '../status/StatusGlyph'
import type { ItemState } from '../status/state'
import type { SignalKind } from './brief'
import styles from './Overview.module.css'

/* ----- The symbols in front of rows and list items ----- */

export type ListIconName = 'parts' | 'connections' | 'questions' | 'yours' | 'start' | 'scope'

const LIST_ICON: Record<ListIconName, LucideIcon> = {
  parts: Boxes,
  connections: Spline,
  questions: CircleHelp,
  yours: SquarePlus,
  start: Play,
  scope: ListTree,
}

/** The symbol of a section: 14px, stroke 1.5, in a box as wide as a marker. */
export function ListIcon({ name }: { name: ListIconName }) {
  const Icon = LIST_ICON[name]
  return (
    <span className={styles.navIcon} aria-hidden="true">
      <Icon size={14} strokeWidth={1.5} {...(name === 'start' ? { fill: 'currentColor' } : {})} />
    </span>
  )
}

/** The kinds of row that have a glyph of their own: the open items and what the user makes. */
export type RowKind = 'question' | 'unknown' | 'assumption' | 'note' | 'link' | 'part'

const KIND_ICON: Record<RowKind, LucideIcon> = {
  question: CircleHelp,
  unknown: SearchX,
  assumption: Lightbulb,
  note: MessageSquare,
  link: Link2,
  part: SquarePlus,
}

/** The kind glyph of a row, 14px with a 1.5px stroke. Pass `icon` to use the glyph a row already carries. */
export function KindGlyph({ kind, icon, className }: { kind?: RowKind; icon?: LucideIcon; className?: string | undefined }) {
  const Icon = icon ?? KIND_ICON[kind ?? 'question']
  return <Icon className={clsx(styles.kind, className)} size={14} strokeWidth={1.5} aria-hidden="true" />
}

/* ----- Signals ----- */

function signalWords(kind: SignalKind, count: number): string {
  if (kind === 'lesson') return 'Has a lesson'
  if (kind === 'open') return count === 1 ? 'open item' : 'open items'
  return count === 1 ? 'note of yours' : 'notes of yours'
}

/**
 * One signal of a part row, in a fixed 40px column: a 16px icon box, a 4px gap, and the number. A zero shows nothing, not even a
 * glyph. The lesson signal shows the glyph and a number only when it is more than 1. The Yours glyph is the state of the notes.
 */
export function SignalCell({ kind, count, state }: { kind: SignalKind; count: number; state?: ItemState | undefined }) {
  const shown = count > 0
  const number = kind === 'lesson' ? count > 1 : shown
  const words = shown ? (kind === 'lesson' ? signalWords(kind, count) : `${count} ${signalWords(kind, count)}`) : undefined
  return (
    <span className={styles.signal} data-signal={kind} data-yours={kind === 'yours' || undefined} title={words}>
      {shown && (
        <>
          <span className={styles.glyph} data-glyph="">
            {kind === 'lesson' && <GraduationCap size={14} strokeWidth={1.5} aria-hidden="true" />}
            {kind === 'open' && <CircleHelp size={14} strokeWidth={1.5} aria-hidden="true" />}
            {kind === 'yours' && <StatusGlyph state={state ?? 'unsent'} withWord />}
          </span>
          {number && (
            <span className={styles.num} data-num="">
              {count}
            </span>
          )}
          <span className="sr-only">{words}</span>
        </>
      )}
    </span>
  )
}

/**
 * The box every row starts with. It holds one glyph, by priority: changed in this revision (a coral dot) over yours over planned
 * (a dashed circle) over the row's own kind glyph, or nothing. The words are for a screen reader.
 */
export function LeadBox({
  changed = false,
  yours = false,
  planned = false,
  glyph,
}: {
  changed?: boolean
  yours?: boolean
  planned?: boolean
  glyph?: ReactNode
}) {
  let inner: ReactNode = glyph
  let words: string | undefined
  if (changed) {
    inner = <span className={styles.dot} aria-hidden="true" />
    words = 'Changed in this revision'
  } else if (yours) {
    inner = <SquarePlus className={styles.yoursMark} size={14} strokeWidth={1.5} aria-hidden="true" />
    words = 'Yours'
  } else if (planned) {
    inner = <CircleDashed className={styles.planned} size={14} strokeWidth={1.5} aria-hidden="true" />
    words = 'Undecided'
  }
  return (
    <span className={styles.lead} data-lead="" data-state={changed ? 'changed' : yours ? 'yours' : planned ? 'planned' : undefined}>
      {inner}
      {words && <span className="sr-only">{words}</span>}
    </span>
  )
}

/** Text that ends in an ellipsis when it does not fit, and gets the whole text as its title only while it is cut. It needs a width. */
export function CutText({
  text,
  name = false,
  groupLabel = false,
  className,
}: {
  text: string
  name?: boolean
  groupLabel?: boolean
  className?: string | undefined
}) {
  const ref = useCutTitle<HTMLSpanElement>(text)
  return (
    <span ref={ref} className={clsx(styles.cut, className)} data-cut="" data-name={name || undefined} data-group-label={groupLabel || undefined} dir="auto">
      {text}
    </span>
  )
}

/** Text that takes two lines and is cut after them. Whether it is cut is read when the pointer comes, so a long list does no work for it. */
export function ClampText({ text, name = false, className }: { text: string; name?: boolean; className?: string | undefined }) {
  return (
    <span
      className={clsx(styles.clamp, className)}
      data-name={name || undefined}
      data-clamp=""
      dir="auto"
      onPointerEnter={(event) => {
        const el = event.currentTarget
        if (el.scrollHeight > el.clientHeight + 1) el.title = text
        else el.removeAttribute('title')
      }}
    >
      {text}
    </span>
  )
}
