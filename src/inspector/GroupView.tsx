import rowsCss from '../app/rows.module.css'
import { GroupDot } from '../app/GroupDot'
import { hueOf } from '../board/hue'
import type { Board } from '../board/schema'
import { groupTarget } from '../notes/targets'
import { plainText } from '../text/markdown'
import { Group, Heading } from './bits'
import { NotesSection } from './notes'
import { usePanel } from './panelContext'
import { spotProps } from './spotlight'
import styles from './view.module.css'

/** What the sidebar shows for a box of the map: its circle and name, what it is, its parts as rows, and its notes. */
export function GroupView({ board, place }: { board: Board; place: number }) {
  const { choose } = usePanel()
  const group = board.groups[place]
  if (!group) return null
  const parts = board.components.filter((c) => c.group === group.id)
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading mark={<GroupDot target={{ form: 'group', id: group.id, hue: hueOf(place) }} />}>{group.label}</Heading>
        {group.description && <p className={styles.lead}>{plainText(group.description)}</p>}
      </div>
      <Group name="parts" title="Parts" count={parts.length}>
        <ul className={styles.rows}>
          {parts.map((part) => (
            <li key={part.id} {...spotProps({ parts: [part.id] })}>
              <button type="button" className={rowsCss.row} data-row={`part:${part.id}`} onClick={() => choose({ type: 'component', id: part.id })}>
                <span className={styles.rowMain}>
                  <span className={styles.rowTitle}>{part.label}</span>
                  <span className={`${styles.rowMeta} ${styles.rowMetaWrap}`}>{plainText(part.summary)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Group>
      <NotesSection target={groupTarget(board, group.id)} />
    </div>
  )
}
