import { KIND_WORDS } from '../app/labels'
import type { Board, BoardConnection } from '../board/schema'
import { Cited, Explanation, GoToPart, Heading, OpenItems, Prop, Props, SourceLine } from './bits'
import { partName } from './names'
import { NotesSection } from './notes'
import { RevisionChange } from './RevisionChange'
import styles from './view.module.css'

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function ConnectionView({ board, relationship: r }: { board: Board; relationship: BoardConnection }) {
  const items = board.items.filter((i) => i.about === r.id)
  const unknown = r.kind === 'unknown'
  const end = (label: 'From' | 'To', id: string) => (
    <Prop label={label}>
      <GoToPart id={id} name={partName(board, id) ?? id} />
    </Prop>
  )

  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading>{r.label}</Heading>
      </div>
      <RevisionChange target={{ type: 'relationship', id: r.id }} />
      <Props>
        {end('From', r.from)}
        <Prop label="Kind">{unknown ? KIND_WORDS.unknown : capital(KIND_WORDS[r.kind])}</Prop>
        {end('To', r.to)}
        <Prop label="Source">
          <SourceLine source={r.source} className={styles.propSource} />
        </Prop>
      </Props>
      {r.explanation && <Explanation source={r.explanation} />}
      <OpenItems items={items} />
      <Cited source={r.source} />
      <NotesSection target={{ type: 'relationship', id: r.id }} />
    </div>
  )
}
