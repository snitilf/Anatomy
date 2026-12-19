import { clsx } from 'clsx'
import buttons from '../app/buttons.module.css'
import type { Board, BoardPart } from '../board/schema'
import { frameGroup } from '../canvas/groupFrame'
import { useCommands } from '../commands/context'
import { Cited, Explanation, Heading, OpenItems, SourceLine } from './bits'
import { ConnectionsBlock } from './ConnectionsBlock'
import { usePlainInputsOutputs } from './hooks'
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
  const items = board.items.filter((i) => i.about === component.id)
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
        <p className={styles.eyebrow}>
          <span>Part</span>
          {group && (
            <>
              <span aria-hidden="true"> · </span>
              <button type="button" className={clsx(buttons.button, buttons.link, buttons.small, styles.eyebrowGroup)} title={group.label} onClick={frame}>
                <span className={styles.clip}>{group.label}</span>
              </button>
            </>
          )}
        </p>
        <Heading>{component.label}</Heading>
        <p className={styles.lead}>{component.summary}</p>
        <SourceLine source={component.source} className={styles.partSource} />
      </div>
      <RevisionChange target={{ type: 'component', id: component.id }} />
      {(component.explanation || hasPlain) && <Explanation source={component.explanation ?? ''} extra={<Takes plain={plain} />} />}
      <ConnectionsBlock partId={component.id} />
      <OpenItems items={items} />
      <Cited source={component.source} />
      <NotesSection target={{ type: 'component', id: component.id }} />
    </div>
  )
}
