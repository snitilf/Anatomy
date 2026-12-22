import { Popover } from '@base-ui/react/popover'
import { clsx } from 'clsx'
import { useState, type ReactNode } from 'react'
import { toast } from '../app/toast'
import buttons from '../app/buttons.module.css'
import styles from './Picker.module.css'
import { pickerListScript, useOnDemand } from '../app/onDemand'
import type { PickerItem } from './pickerItems'

/**
 * A button that opens a searchable list in a popover. Picking a row calls `onPick` and closes it.
 * `open` and `onOpenChange` let a command open it from the keyboard.
 */
export function Picker({
  label,
  trigger,
  items,
  onPick,
  placeholder = 'Search parts',
  open: controlled,
  onOpenChange,
  className,
  title,
}: {
  label: string
  trigger: ReactNode
  items: readonly PickerItem[]
  onPick: (value: string) => void
  placeholder?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string | undefined
  /** The full text of a trigger that may be cut short. */
  title?: string
}) {
  const [own, setOwn] = useState(false)
  const open = controlled ?? own
  const setOpen = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  // The search library loads when the browser is idle, or the first time a picker opens.
  const listReady = useOnDemand(pickerListScript, open, () => {
    toast.error('The list could not load.')
    setOpen(false)
  })
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={className ?? clsx(buttons.button, buttons.small)} aria-label={label} title={title}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="bottom" align="start" sideOffset={4} collisionPadding={8}>
          <Popover.Popup className={styles.popup} aria-label={label} data-dismissible>
            {listReady && (
              <pickerListScript.Component
                label={label}
                items={items}
                placeholder={placeholder}
                onPick={(value) => {
                  setOpen(false)
                  onPick(value)
                }}
              />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
