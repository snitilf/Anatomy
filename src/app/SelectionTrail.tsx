import { clsx } from 'clsx'
import { X } from 'lucide-react'
import { useImperativeHandle, type Ref } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useCommand, useCommands } from '../commands/context'
import { frameGroup } from '../canvas/groupFrame'
import buttons from './buttons.module.css'
import { trailOf } from './crumbs'
import { Tip } from './Tip'
import { useAppStore, useAppStoreApi } from './store'
import styles from './TopBar.module.css'
import { useCutTitle } from './useCutTitle'
import { useUi } from './ui'

/** A crumb button. Its name is cut with an ellipsis when the bar is short, and only then it has the full name as its native title (D233). */
export function CrumbButton({
  label,
  className,
  buttonRef,
  current,
  onClick,
}: {
  label: string
  className?: string
  buttonRef?: Ref<HTMLButtonElement>
  current?: boolean
  onClick: () => void
}) {
  const ref = useCutTitle<HTMLButtonElement>(label)
  useImperativeHandle(buttonRef, () => ref.current as HTMLButtonElement)
  return (
    <button type="button" ref={ref} className={className} data-cut aria-current={current ? 'location' : undefined} onClick={onClick}>
      {label}
    </button>
  )
}

/**
 * Where the selection sits on the map: its group, its name, and a button that goes back to the whole board. There is nothing here
 * without a selection, since the name of the board is at the left end of the bar.
 * The group frames the group, the name zooms to the selection, and the button clears the selection.
 */
export function SelectionTrail() {
  const store = useAppStoreApi()
  const { context } = useCommands()
  const back = useCommand('goto.board')
  const zoomSelection = useCommand('zoom.selection')
  const zoomBundle = useCommand('zoom.bundle')
  // Only the words of the trail are read, so a drawing or the Overview's selection never renders the bar.
  const trail = useAppStore(
    useShallow((s) => {
      const t = s.board && s.walkthrough === undefined ? trailOf(s.board, s.layer, s.selection) : undefined
      return { groupId: t?.group?.id, groupLabel: t?.group?.label, label: t?.last.label, kind: t?.last.kind }
    }),
  )
  const onMap = useUi((u) => u.view === 'map')
  if (trail.label === undefined || trail.kind === undefined || !onMap) return null
  const group = trail.groupId === undefined || trail.groupLabel === undefined ? undefined : { id: trail.groupId, label: trail.groupLabel }
  const last = { label: trail.label, kind: trail.kind }
  const zoom = last.kind === 'bundle' ? zoomBundle : zoomSelection

  /** Clears the selection and puts focus back on the map element that was selected, since this trail is gone with the selection. */
  const leave = () => {
    const selected = store.getState().selection
    back.run()
    if (!selected || selected.type === 'board') return
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${CSS.escape(selected.id)}"], .react-flow__edge[data-id="${CSS.escape(selected.id)}"]`,
      )
      target?.focus({ preventScroll: true })
    })
  }
  const frame = () => {
    const camera = context().camera
    const board = store.getState().board
    if (camera && board && group) frameGroup(camera, board, group.id)
  }
  // A new selection has new names, so it starts with a fresh measure.
  return (
    <nav className={styles.trail} aria-label="Selection" key={JSON.stringify(trail)}>
      <span className={styles.rule} aria-hidden="true" />
      {group && (
        <>
          <CrumbButton label={group.label} className={clsx(buttons.button, buttons.quiet, styles.crumb, styles.group)} onClick={frame} />
          <span className={styles.slash} aria-hidden="true">
            /
          </span>
        </>
      )}
      <CrumbButton label={last.label} className={clsx(buttons.button, buttons.quiet, styles.crumb, styles.part, styles.last)} current onClick={zoom.run} />
      <Tip label="Back to board" keys={back.shortcut}>
        <button
          type="button"
          className={clsx(buttons.button, buttons.quiet, buttons.icon, styles.iconButton, styles.leave)}
          aria-label="Back to board"
          onClick={leave}
        >
          <X size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </Tip>
    </nav>
  )
}
