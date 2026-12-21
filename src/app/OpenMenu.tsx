import { Popover } from '@base-ui/react/popover'
import { useState, type ReactElement } from 'react'
import { toast } from 'sonner'
import { openMenuScript, useOnDemand } from './onDemand'
import styles from './OpenMenu.module.css'

/** A press leaves focus on the trigger. Only a keyboard opening moves it into the panel, so no ring flashes on the first button. */
const focusOnKeyboard = (openType: string) => openType === 'keyboard'

/**
 * What this page can open: a project folder opened before, a board saved in this browser, or an example.
 * It is a popover and not a menu because saved boards carry two buttons each, which a menu's single list cannot hold.
 * The top bar's folder crumb is its trigger.
 */
export function OpenMenu({ trigger }: { trigger: ReactElement }) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  useOnDemand(openMenuScript, open, () => {
    toast.error('The Open menu could not load.')
    close()
  })
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="bottom" align="start" sideOffset={4} collisionPadding={12}>
          <Popover.Popup className={styles.panel} aria-label="Open" data-dismissible initialFocus={focusOnKeyboard}>
            <openMenuScript.Component onChosen={close} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
