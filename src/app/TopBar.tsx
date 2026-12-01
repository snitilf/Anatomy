import { clsx } from 'clsx'
import { ChevronDown, Keyboard, PanelRight, Search } from 'lucide-react'
import { useRef } from 'react'
import { useCommand } from '../commands/context'
import { ariaShortcut } from '../commands/keys'
import buttons from './buttons.module.css'
import { BoardCrumbs } from './BoardCrumbs'
import { Kbd } from './Kbd'
import { BrandMark } from './BrandMark'
import { useCrumbRoom } from './crumbRoom'
import { OpenMenu } from './OpenMenu'
import { SaveStatus } from './SaveStatus'
import { SendMenu } from './SendMenu'
import { SettingsMenu } from './SettingsMenu'
import { useAppStore } from './store'
import { Tip } from './Tip'
import { ViewTabs } from './ViewTabs'
import styles from './TopBar.module.css'
import { useSidebarShown, useUi } from './ui'
import { useWorkspace } from './workspaceContext'

/** The mark and where the board came from: the folder's name, a file, or an example. It opens the Open popover. */
function Crumb() {
  const { folder, origin } = useWorkspace()
  const name = origin === 'folder' && folder ? folder.name : origin === 'example' ? 'Example' : 'Local file'
  return (
    <OpenMenu
      trigger={
        <button type="button" className={clsx(buttons.button, buttons.quiet, styles.crumb)} aria-label={name}>
          <BrandMark className={styles.mark} />
          <span className={styles.crumbText}>{name}</span>
          <ChevronDown className={styles.chevron} size={12} strokeWidth={1.5} aria-hidden="true" />
        </button>
      }
    />
  )
}

export function TopBar() {
  const title = useAppStore((s) => s.board?.title)
  const open = useSidebarShown()
  const view = useUi((u) => u.view)
  const menu = useCommand('menu')
  const sidebar = useCommand('sidebar.toggle')
  const shortcuts = useCommand('shortcuts')
  const hasBoard = title !== undefined
  const nav = useRef<HTMLElement>(null)
  const room = useCrumbRoom(nav)
  return (
    <header className={styles.bar}>
      {hasBoard ? (
        <>
          <div className={styles.start}>
            <nav ref={nav} className={styles.trail} aria-label="Breadcrumb">
              <Crumb />
              <span className={styles.slash} aria-hidden="true">
                /
              </span>
              <BoardCrumbs title={title} room={room} />
            </nav>
            <div className={styles.save}>
              <SaveStatus />
            </div>
          </div>
          <ViewTabs />
          {view !== 'overview' && <h1 className="sr-only">{title}</h1>}
        </>
      ) : (
        <div className={styles.brand}>
          <BrandMark className={styles.mark} />
          <span className={styles.wordmark}>Anatomy</span>
        </div>
      )}
      <div className={styles.end}>
        <div className={styles.group}>
          <Tip label="Command menu" keys={menu.shortcut}>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, styles.search)}
              onClick={menu.run}
              aria-description="Opens the command menu"
              aria-keyshortcuts={ariaShortcut(menu.command.keys?.[0])}
              aria-haspopup="dialog"
            >
              <Search size={16} strokeWidth={1.5} aria-hidden="true" />
              <span className={styles.searchWord}>Search</span>
              {menu.shortcut && (
                <Kbd className={styles.keys} hidden>
                  {menu.shortcut}
                </Kbd>
              )}
            </button>
          </Tip>
        </div>
        {hasBoard && (
          <div className={styles.group}>
            <SendMenu />
          </div>
        )}
        <div className={styles.group}>
          {hasBoard && (
            <Tip label={open ? 'Hide sidebar' : 'Show sidebar'} keys={sidebar.shortcut}>
              <button
                type="button"
                className={clsx(buttons.button, buttons.quiet, buttons.icon, styles.toggle)}
                onClick={sidebar.run}
                aria-label={open ? 'Hide sidebar' : 'Show sidebar'}
                aria-pressed={open}
                aria-controls={open ? 'sidebar' : undefined}
              >
                <PanelRight size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
          )}
          <Tip label="Keyboard shortcuts" keys={shortcuts.shortcut}>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, buttons.icon, styles.shortcuts)}
              onClick={shortcuts.run}
              aria-label="Keyboard shortcuts"
              aria-haspopup="dialog"
              aria-keyshortcuts={ariaShortcut(shortcuts.command.keys?.[0])}
            >
              <Keyboard size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
          <SettingsMenu className={styles.settings} />
        </div>
      </div>
    </header>
  )
}
