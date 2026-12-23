import { Popover } from '@base-ui/react/popover'
import { clsx } from 'clsx'
import { useState } from 'react'
import { toast } from '../app/toast'
import buttons from '../app/buttons.module.css'
import styles from './Picker.module.css'
import { pickerListScript, useOnDemand } from '../app/onDemand'
import type { Board } from '../board/schema'
import type { Target } from '../layer/model'
import { pickedTarget, targetItems } from './answers'

/**
 * The button that attaches an item whose target is gone to another one: it opens a searchable list in a popover.
 * `from` is the target it had. Picking a row calls `onPick` with what the row names, and closes the list.
 */
export function Picker({ board, from, onPick }: { board: Board; from: Target; onPick: (target: Target | undefined) => void }) {
  const [open, setOpen] = useState(false)
  // The search library loads when the browser is idle, or the first time a picker opens.
  const listReady = useOnDemand(pickerListScript, open, () => {
    toast.error('The list could not load.')
    setOpen(false)
  })
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={clsx(buttons.button, buttons.small)} aria-label="Attach to">
        Attach to
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="bottom" align="start" sideOffset={4} collisionPadding={8}>
          <Popover.Popup className={styles.popup} aria-label="Attach to" data-dismissible>
            {listReady && (
              <pickerListScript.Component
                label="Attach to"
                items={targetItems(board, { steps: from.type === 'step' })}
                placeholder="Search parts and connections"
                onPick={(value) => {
                  setOpen(false)
                  onPick(pickedTarget(board, value))
                }}
              />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
