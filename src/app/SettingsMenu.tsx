import { Menu } from '@base-ui/react/menu'
import { clsx } from 'clsx'
import { SlidersHorizontal } from '../icons/icons'
import { useState } from 'react'
import { useCommand } from '../commands/context'
import buttons from './buttons.module.css'
import { Kbd } from './Kbd'
import menu from './menu.module.css'
import rows from './rows.module.css'
import { Tip } from './Tip'
import { useUi } from './ui'

export interface SettingsMenuProps {
  className?: string | undefined
  /** Opens the menu as it mounts: the user pressed the button that stood in for it while its script loaded. */
  openAtMount?: boolean | undefined
}

/** The keyboard shortcuts, and the guide for making a board. It has a script of its own; `SettingsButton` stands in for it until it loads. */
export function SettingsMenu({ className, openAtMount = false }: SettingsMenuProps) {
  const shortcuts = useCommand('shortcuts')
  const ShortcutsIcon = shortcuts.command.icon
  const howTo = useCommand('howto')
  const HowToIcon = howTo.command.icon
  const [open, setOpen] = useState(openAtMount)
  // The command menu opens by its key from here too, and never on top of another menu.
  const commandMenu = useUi((u) => u.menuOpen)
  if (commandMenu && open) setOpen(false)
  return (
    <Menu.Root open={open} onOpenChange={setOpen}>
      <Tip label="Settings">
        <Menu.Trigger className={clsx(buttons.button, buttons.quiet, buttons.icon, className)} aria-label="Settings">
          <SlidersHorizontal size={14} />
        </Menu.Trigger>
      </Tip>
      <Menu.Portal>
        <Menu.Positioner className={menu.positioner} side="bottom" align="end" sideOffset={4} collisionPadding={8}>
          <Menu.Popup className={menu.popup} data-dismissible>
            {/* Rows in one group touch, as in the other menus. */}
            <Menu.Group>
              <Menu.Item className={clsx(rows.row, rows.nav)} onClick={shortcuts.run}>
                <ShortcutsIcon className={rows.icon} size={14} />
                <span>{shortcuts.label}</span>
                {shortcuts.shortcut && <Kbd className={rows.meta}>{shortcuts.shortcut}</Kbd>}
              </Menu.Item>
              <Menu.Item className={clsx(rows.row, rows.nav)} onClick={howTo.run}>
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
