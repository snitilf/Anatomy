import { clsx } from 'clsx'
import styles from './Icon.module.css'

/** The sizes an icon is drawn at: 14 in a control, a row or a notice, 12 beside small words, and 16 at most. */
export interface IconProps {
  size: 12 | 14 | 16
  className?: string | undefined
}

export type IconComponent = (props: IconProps) => React.JSX.Element

/** How the module corrects one shape, so that no call has to. */
interface Correction {
  mirrored?: boolean
  /** For a shape whose lines are so close that they run together on a screen of one device pixel to the pixel. */
  dense?: boolean
}

/**
 * One Phosphor icon, from its path on the 256 grid. The regular weight draws a line of 16 on that grid, so the line keeps
 * one weight beside the words at every size. It is hidden from screen readers: the words or the label beside it say it.
 */
export function Icon({ d, size, className, mirrored = false, dense = false }: IconProps & Correction & { d: string }) {
  return (
    <svg className={clsx(dense && styles.dense, className)} width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">
      <path d={d} transform={mirrored ? 'matrix(-1 0 0 1 256 0)' : undefined} />
    </svg>
  )
}
