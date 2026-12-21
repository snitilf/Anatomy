import { REVISION_WORDS, type MarkKind } from './revisionWords'
import styles from './RevisionMark.module.css'

const GLYPH: Record<MarkKind, string> = {
  new: 'M4 1V7M1 4H7',
  changed: '',
  removed: 'M1 4H7',
}

/**
 * What a revision did to a part or a line, as a small round bead: a plus for new, a dot for changed, a minus for removed.
 * The word opens beside the glyph when the part that holds the bead is hovered, focused or selected (see the sheet).
 * The part names the change to a screen reader, so the bead is hidden from it.
 */
export function RevisionMark({ kind }: { kind: MarkKind }) {
  return (
    <span className={styles.mark} data-bead={kind} aria-hidden="true">
      <svg viewBox="0 0 8 8" className={styles.glyph}>
        {kind === 'changed' ? (
          <circle cx="4" cy="4" r="2.6" fill="currentColor" />
        ) : (
          <path d={GLYPH[kind]} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" fill="none" />
        )}
      </svg>
      <span className={styles.word} data-bead-word="">
        {REVISION_WORDS[kind]}
      </span>
    </span>
  )
}
