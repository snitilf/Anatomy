import { clsx } from 'clsx'
import { useId, type ReactNode } from 'react'
import { STATE_TONE } from '../status/state'
import { plainPath } from '../workspace/plain'
import { goneMessage, unreadableMessage } from '../workspace/recent'
import buttons from './buttons.module.css'
import page from './EmptyState.module.css'
import styles from './MapCard.module.css'
import type { MapDrawing } from './MapDrawing'
import { useCutTitle } from './useCutTitle'
import type { DrawnPreview } from './useMapPreviews'

/** The end of a path that always shows, when the folder name itself is longer than this. */
const LONGEST_NAME = 24
const END = 16

/**
 * A path on one line whose end always shows: the folders before the last one give way, and it keeps its first character at the
 * front. A screen reader gets the whole path, and the pointer does when some of it is cut.
 */
function CardPath({ path, id }: { path: string; id: string }) {
  const ref = useCutTitle<HTMLSpanElement>(path)
  const name = Math.max(0, path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const at = path.length - name > LONGEST_NAME ? path.length - END : name
  return (
    <span ref={ref} id={id} className={styles.path}>
      <span className="sr-only">{path}</span>
      <span aria-hidden="true" className={styles.start} data-cut="">
        {path.slice(0, at)}
      </span>
      <span aria-hidden="true" className={styles.end} data-cut="">
        {path.slice(at)}
      </span>
    </span>
  )
}

function CardName({ name }: { name: string }) {
  const ref = useCutTitle<HTMLSpanElement>(name)
  return (
    <span ref={ref} className={styles.name} data-cut="">
      {name}
    </span>
  )
}

interface MapCardProps {
  name: string
  /** Where the folder is. A board that this browser keeps has none. */
  path?: string
  preview: DrawnPreview | undefined
  /** Draws the preview. It comes with the script that makes the pictures. */
  Drawing: typeof MapDrawing | undefined
  /** The last line, when nothing waits. */
  last: string | undefined
  /** The folder is not there, or may not be read. */
  lost?: 'gone' | 'unreadable' | undefined
  onOpen: () => void
  /** Takes a folder that is not there out of the list. */
  onRemove?: (card: HTMLElement) => void
  /** Buttons beside the card, never inside it. */
  actions?: ReactNode
}

/**
 * One map: its picture, its name, where it is, and what waits or when it was opened. The whole card opens it, except a folder
 * that is not there, which has nothing to open. The picture has its shape and the last line its height from the start, so
 * nothing moves when a picture arrives.
 */
export function MapCard({ name, path, preview, Drawing, last, lost, onOpen, onRemove, actions }: MapCardProps) {
  const id = useId()
  const gone = lost === 'gone'
  let note: string | undefined
  if (lost && path !== undefined) note = gone ? goneMessage(path) : unreadableMessage(path)
  else if (preview?.kind === 'none') note = 'No map yet'
  else if (preview?.kind === 'broken') note = 'This board cannot be read'
  const waiting = !lost && preview?.kind === 'map' ? preview.waiting : undefined
  // The last line says something when a map waits, or when the folder has a time.
  const said = waiting ?? last
  const described = clsx(note !== undefined && `${id}note`, path !== undefined && `${id}path`, said && `${id}last`) || undefined

  const inside = (
    <>
      <span className={styles.preview}>
        {note === undefined ? (
          preview?.kind === 'map' && Drawing && <Drawing outline={preview.outline} className={clsx(styles.map, preview.fresh && styles.fresh)} />
        ) : (
          <span className={styles.note} id={`${id}note`}>
            {note}
          </span>
        )}
        {gone && onRemove && (
          <button
            type="button"
            className={clsx(buttons.button, buttons.small)}
            aria-describedby={`${id}note`}
            onClick={(event) => onRemove(event.currentTarget.closest('li') as HTMLElement)}
          >
            Remove from the list
          </button>
        )}
      </span>
      <span className={styles.body}>
        <CardName name={name} />
        {path !== undefined && <CardPath path={plainPath(path)} id={`${id}path`} />}
        <span className={styles.last} id={`${id}last`}>
          {/* What waits is an answer or a change, so the dot has the color of an answer that waits. */}
          {waiting !== undefined && <span className={styles.dot} style={{ background: `var(${STATE_TONE.answered.glyph})` }} aria-hidden="true" />}
          {said}
        </span>
      </span>
    </>
  )

  return (
    <li className={styles.item} data-card="">
      {gone ? (
        <div className={styles.card} data-lost="">
          {inside}
        </div>
      ) : (
        <button
          type="button"
          className={clsx(styles.card, page.inked)}
          data-lost={lost ? '' : undefined}
          aria-label={`Open ${name}`}
          aria-describedby={described}
          onClick={onOpen}
        >
          {inside}
        </button>
      )}
      {actions && <div className={styles.actions}>{actions}</div>}
    </li>
  )
}
