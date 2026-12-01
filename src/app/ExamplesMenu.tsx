import { clsx } from 'clsx'
import { BookOpen } from 'lucide-react'
import { EXAMPLES, openExample } from './examples'
import rows from './rows.module.css'
import styles from './ExamplesMenu.module.css'
import { useCutTitle } from './useCutTitle'
import { useWorkspace } from './workspaceContext'

/** The built-in example boards, as a list of buttons. */
export function ExampleList({ onChosen }: { onChosen?: () => void }) {
  const { openText } = useWorkspace()
  return (
    <ul className={styles.plain}>
      {EXAMPLES.map((example) => (
        <li key={example.id}>
          <button
            type="button"
            className={clsx(rows.row, styles.item)}
            onClick={() => {
              onChosen?.()
              void openExample(example, (fileName, text) => openText(fileName, text, 'example'))
            }}
          >
            <BookOpen className={rows.icon} size={14} strokeWidth={1.5} aria-hidden="true" />
            <ExampleTitle title={example.title} />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** An example's name. A long one is cut short, and only then it has its full text as the title (D233). */
function ExampleTitle({ title }: { title: string }) {
  const ref = useCutTitle<HTMLSpanElement>(title)
  return (
    <span ref={ref} className={styles.itemTitle} data-cut>
      {title}
    </span>
  )
}
