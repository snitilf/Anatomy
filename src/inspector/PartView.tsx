import { clsx } from 'clsx'
import buttons from '../app/buttons.module.css'
import type { Board, BoardPart } from '../board/schema'
import { frameGroup } from '../canvas/groupFrame'
import { useCommands } from '../commands/context'
import { Explanation, Heading, OverviewCounts, SourceLine } from './bits'
import { ConnectionsBlock } from './ConnectionsBlock'
import { usePlainInputsOutputs } from './hooks'
import { plainText } from '../text/markdown'
import { NotesSection } from './notes'
import { RevisionChange } from './RevisionChange'
import styles from './view.module.css'

/** What a part takes in and gives out that no connection names, as prose. */
function Takes({ plain }: { plain: ReturnType<typeof usePlainInputsOutputs> }) {
  return (
    <>
      {(
        [
          ['Takes in', plain.in],
          ['Gives out', plain.out],
        ] as const
      ).map(([label, list]) =>
        list.length === 0 ? null : (
          <div key={label} className={styles.takes}>
            <h4 className={styles.takesLabel}>{label}</h4>
            <ul className={styles.bullets}>
              {list.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </div>
        ),
      )}
    </>
  )
}

export function PartView({ board, component }: { board: Board; component: BoardPart }) {
  const { context } = useCommands()
  const group = board.groups.find((g) => g.id === component.group)
  const plain = usePlainInputsOutputs(component.id)
  const hasPlain = plain.in.length + plain.out.length > 0
  const frame = () => {
    const camera = context().camera
    if (camera && group) frameGroup(camera, board, group.id)
  }
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading>{component.label}</Heading>
        <p className={styles.lead}>{plainText(component.summary)}</p>
        <SourceLine source={component.source} className={styles.partSource} />
        {group && (
          <p className={clsx(styles.partSource, styles.inLine)}>
            <span className={styles.inWord}>In</span>
            <button type="button" className={clsx(buttons.button, buttons.link, buttons.small, styles.inGroup)} title={group.label} onClick={frame}>
              <span className={styles.clip}>{group.label}</span>
            </button>
          </p>
        )}
      </div>
      <RevisionChange target={{ type: 'component', id: component.id }} />
      {(component.explanation || hasPlain) && <Explanation source={component.explanation ?? ''} extra={<Takes plain={plain} />} />}
      <ConnectionsBlock partId={component.id} />
      <OverviewCounts id={component.id} />
      <NotesSection target={{ type: 'component', id: component.id }} />
    </div>
  )
}
