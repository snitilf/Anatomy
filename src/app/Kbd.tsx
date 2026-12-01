import { clsx } from 'clsx'
import { capsOf } from '../commands/keys'
import styles from './Kbd.module.css'

/**
 * A shortcut as keycaps, one cap per key: `⌘` `K`, or `G` then `O` for a sequence.
 * It takes the printed shortcut of `formatKeys`, and the color of the text around it.
 * Every shortcut on the page is drawn by this component, so a key never reads as a loose character.
 */
export function Kbd({ children, className, hidden = false }: { children: string; className?: string | undefined; hidden?: boolean }) {
  return (
    <kbd className={clsx(styles.keys, className)} aria-hidden={hidden || undefined}>
      {capsOf(children).map((cap, i) =>
        cap === 'then' ? (
          <span key={i} className={styles.then}>
            then
          </span>
        ) : (
          <kbd key={i} className={styles.cap}>
            {cap}
          </kbd>
        ),
      )}
    </kbd>
  )
}
