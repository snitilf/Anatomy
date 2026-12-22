import { Menu } from '@base-ui/react/menu'
import { clsx } from 'clsx'
import { useRef, useState } from 'react'
import { Lifebuoy } from '../icons/icons'
import { useCommand } from '../commands/context'
import buttons from './buttons.module.css'
import { Kbd } from './Kbd'
import menu from './menu.module.css'
import rows from './rows.module.css'
import { Tip } from './Tip'
import { useUi } from './ui'

export interface HelpMenuProps {
  className?: string | undefined
  /** Opens the menu as it mounts: the user pressed the button that stood in for it while its script loaded. */
  openAtMount?: boolean | undefined
}

/** The keyboard shortcuts, and the guide for making a board. It has a script of its own; `HelpButton` stands in for it until it loads. */
export function HelpMenu({ className, openAtMount = false }: HelpMenuProps) {
  const shortcuts = useCommand('shortcuts')
  const ShortcutsIcon = shortcuts.command.icon
  const howTo = useCommand('howto')
  const HowToIcon = howTo.command.icon
  const trigger = useRef<HTMLButtonElement>(null)
  const picked = useRef<(() => void) | undefined>(undefined)
  /**
   * A dialog gives the focus back to what had it, and a menu row is gone by then. So the picked command runs once the menu
   * is closed, from the button. The open menu keeps the focus in itself, so the button cannot take it earlier.
   */
  const runPicked = (open: boolean) => {
    const run = picked.current
    picked.current = undefined
    if (open || !run) return
    trigger.current?.focus()
    run()
  }
  const [open, setOpen] = useState(openAtMount)
  // The command menu opens by its key from here too, and never on top of another menu.
  const commandMenu = useUi((u) => u.menuOpen)
  if (commandMenu && open) setOpen(false)
  return (
    <Menu.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={runPicked}>
      <Tip label="Help">
        <Menu.Trigger ref={trigger} className={clsx(buttons.button, buttons.quiet, buttons.icon, className)} aria-label="Help">
          <Lifebuoy size={14} />
        </Menu.Trigger>
      </Tip>
      <Menu.Portal>
        <Menu.Positioner className={menu.positioner} side="bottom" align="end" sideOffset={4} collisionPadding={8}>
          <Menu.Popup className={menu.popup} data-dismissible>
            {/* Rows in one group touch, as in the other menus. */}
            <Menu.Group>
              <Menu.Item className={clsx(rows.row, rows.nav)} onClick={() => (picked.current = shortcuts.run)}>
                <ShortcutsIcon className={rows.icon} size={14} />
                <span>{shortcuts.label}</span>
                {shortcuts.shortcut && <Kbd className={rows.meta}>{shortcuts.shortcut}</Kbd>}
              </Menu.Item>
              <Menu.Item className={clsx(rows.row, rows.nav)} onClick={() => (picked.current = howTo.run)}>
                <HowToIcon className={rows.icon} size={14} />
                <span>{howTo.label}</span>
              </Menu.Item>
            </Menu.Group>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
