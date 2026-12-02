import { useCommand } from '../commands/context'
import { Segmented, type SegmentedOption } from './Segmented'
import { useAppStore } from './store'
import styles from './TopBar.module.css'
import { useUi, useUiApi } from './ui'
import { showView } from './viewActions'
import type { View } from './view'

/** Map and Overview: two views of the same board, centered in the top bar. */
export function ViewTabs() {
  const ui = useUiApi()
  const view = useUi((u) => u.view)
  const boardId = useAppStore((s) => s.board?.id)
  // The keys are the ones of the Go to commands, so the tooltip never holds a second copy of them.
  const map = useCommand('view.map')
  const overview = useCommand('view.overview')
  const options: SegmentedOption<View>[] = [
    { value: 'map', label: 'Map', hint: { label: 'Map', keys: map.shortcut } },
    { value: 'overview', label: 'Overview', hint: { label: 'Overview', keys: overview.shortcut } },
  ]
  return (
    <div className={styles.center}>
      <Segmented kind="tabs" label="View" value={view} options={options} onChange={(value) => showView(ui, boardId, value)} />
    </div>
  )
}
