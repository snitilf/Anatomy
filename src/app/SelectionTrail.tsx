import { clsx } from 'clsx'
import { useShallow } from 'zustand/react/shallow'
import { useCommand, useCommands } from '../commands/context'
import { frameGroup } from '../canvas/groupFrame'
import buttons from './buttons.module.css'
import { trailOf } from './crumbs'
import { GroupDot } from './GroupDot'
import { useAppStore, useAppStoreApi } from './store'
import styles from './TopBar.module.css'
import { useCutTitle } from './useCutTitle'
import { useUi } from './ui'

/** A crumb button. Its name is cut with an ellipsis when the bar is short, and only then it has the full name as its native title (D233). */
export function CrumbButton({ label, className, current, onClick }: { label: string; className?: string; current?: boolean; onClick: () => void }) {
  const ref = useCutTitle<HTMLButtonElement>(label)
  return (
    <button type="button" ref={ref} className={className} data-cut aria-current={current ? 'location' : undefined} onClick={onClick}>
      {label}
    </button>
  )
}

/**
 * Where you are on the map: the circle and the name of the group, then the name of the part or the line. There is nothing here
 * without a selection, since the name of the board is at the left end of the bar. The group frames the group and the name zooms to
 * the selection. The way back is the panel and Escape.
 */
export function SelectionTrail() {
  const store = useAppStoreApi()
  const { context } = useCommands()
  const zoomSelection = useCommand('zoom.selection')
  const zoomBundle = useCommand('zoom.bundle')
  // Only the words of the trail are read, so a drawing or the Overview's selection never renders the bar.
  const trail = useAppStore(
    useShallow((s) => {
      const t = s.board ? trailOf(s.board, s.selection) : undefined
      const own = t?.last.kind === 'group' ? t.last : undefined
      return {
        groupId: t?.group?.id,
        groupLabel: t?.group?.label,
        groupHue: t?.group?.hue,
        label: t?.last.label,
        kind: t?.last.kind,
        ownId: own?.id,
        ownHue: own?.hue,
      }
    }),
  )
  const onMap = useUi((u) => u.view === 'map')
  if (trail.label === undefined || trail.kind === undefined || !onMap) return null
  const group =
    trail.groupId === undefined || trail.groupLabel === undefined || trail.groupHue === undefined
      ? undefined
      : { id: trail.groupId, label: trail.groupLabel, hue: trail.groupHue }
  const last = { label: trail.label, kind: trail.kind }
  const zoom = last.kind === 'bundle' ? zoomBundle : zoomSelection

  const frame = () => {
    const camera = context().camera
    const board = store.getState().board
    if (camera && board && group) frameGroup(camera, board, group.id)
  }
  // A new selection has new names, so it starts with a fresh measure.
  return (
    <nav className={styles.trail} aria-label="Where you are" key={JSON.stringify(trail)}>
      <span className={styles.rule} aria-hidden="true" />
      {group && (
        <>
          <GroupDot target={{ form: 'group', id: group.id, hue: group.hue }} />
          <CrumbButton label={group.label} className={clsx(buttons.button, buttons.quiet, styles.crumb, styles.group)} onClick={frame} />
          <span className={styles.slash} aria-hidden="true">
            /
          </span>
        </>
      )}
      {trail.ownId !== undefined && trail.ownHue !== undefined && <GroupDot target={{ form: 'group', id: trail.ownId, hue: trail.ownHue }} />}
      <CrumbButton label={last.label} className={clsx(buttons.button, buttons.quiet, styles.crumb, styles.part)} current onClick={zoom.run} />
    </nav>
  )
}
