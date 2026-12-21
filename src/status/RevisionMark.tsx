import type { IconComponent } from '../icons/Icon'
import { Dot, Minus, Plus } from '../icons/icons'
import { REVISION_WORDS, type MarkKind } from './revisionWords'
import styles from './RevisionMark.module.css'

const SIGN: Record<MarkKind, IconComponent> = { new: Plus, changed: Dot, removed: Minus }

/**
 * What a revision did to a part or a line, as a small round bead: a plus for new, a dot for changed, a minus for removed.
 * The word opens beside the sign when the part that holds the bead is hovered, focused or selected (see the sheet).
 * The part names the change to a screen reader, so the bead is hidden from it.
 */
export function RevisionMark({ kind }: { kind: MarkKind }) {
  const Sign = SIGN[kind]
  return (
    <span className={styles.mark} data-bead={kind} aria-hidden="true">
      <Sign size={12} className={styles.glyph} />
      <span className={styles.word} data-bead-word="">
        {REVISION_WORDS[kind]}
      </span>
    </span>
  )
}
