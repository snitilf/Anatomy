import { clsx } from 'clsx'
import styles from './GroupDot.module.css'
import type { MarkerTarget } from './markerTarget'

/**
 * The small circle of a group, in the color its area has on the map. Parts with no group get a ring and no fill, so neither is
 * told by its color alone. The name always stands beside it, so a screen reader skips it.
 */
export function GroupDot({ target, className }: { target: MarkerTarget; className?: string | undefined }) {
  return (
    <span
      className={clsx(styles.dot, className)}
      data-group-dot=""
      data-form={target.form}
      data-hue={target.form === 'group' ? target.hue : undefined}
      aria-hidden="true"
    />
  )
}
