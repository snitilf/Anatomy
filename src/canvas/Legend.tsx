import { Popover } from '@base-ui/react/popover'
import { KeyRound } from 'lucide-react'
import { Tip } from '../app/Tip'
import { SOURCE_LABEL } from '../app/labels'
import { useUi, useUiApi } from '../app/ui'
import { LINE_INK, SELECTED_WIDTH } from './kinds'
import { lineKeyRows } from './lineKey'
import styles from './Legend.module.css'

/** The rows are the same until a style changes, so they are worked out once. */
const ROWS = lineKeyRows()

/** What each kind of line and each card edge means, behind a small button next to the zoom bar. */
export function LineKey() {
  const open = useUi((u) => u.lineKeyOpen)
  const ui = useUiApi()
  return (
    <Popover.Root open={open} onOpenChange={ui.setLineKeyOpen}>
      <Tip label="Line key" side="top">
        <Popover.Trigger className={styles.button} aria-label="Line key">
          <KeyRound size={14} strokeWidth={1.5} aria-hidden="true" />
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="top" align="start" sideOffset={6} collisionPadding={8}>
          <Popover.Popup className={styles.list} aria-label="Line key" data-dismissible>
            <ul className={styles.rows}>
              {ROWS.map(({ kinds, style: s, label, words }) => (
                <li key={kinds.join('|')} className={styles.row} title={words}>
                  <svg width="32" height="12" viewBox="0 0 32 12" aria-hidden="true">
                    <line
                      x1="2"
                      y1="6"
                      x2="30"
                      y2="6"
                      stroke={LINE_INK}
                      strokeWidth={s.width}
                      strokeDasharray={s.dash || undefined}
                      strokeLinecap={s.dash.startsWith('1.5') ? 'round' : 'butt'}
                    />
                  </svg>
                  <span>{label}</span>
                </li>
              ))}
              <li className={styles.row}>
                <svg width="32" height="12" viewBox="0 0 32 12" aria-hidden="true">
                  <rect className={styles.proposal} x="6.5" y="0.5" width="19" height="11" rx="1.5" />
                </svg>
                <span>{SOURCE_LABEL['agent-proposal']}</span>
              </li>
              {/* The path of a walkthrough step: the line the map lights in Coral while a walkthrough plays (D234). */}
              <li className={styles.row} data-walkthrough="">
                <svg width="32" height="12" viewBox="0 0 32 12" aria-hidden="true">
                  <line x1="2" y1="6" x2="30" y2="6" stroke="var(--line-strong)" strokeWidth={SELECTED_WIDTH} strokeLinecap="butt" />
                </svg>
                <span>Walkthrough step</span>
              </li>
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
