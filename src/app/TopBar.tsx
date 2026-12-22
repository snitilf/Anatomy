import { clsx } from 'clsx'
import { Keyboard, MagnifyingGlass, SidebarSimple } from '../icons/icons'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useCommand } from '../commands/context'
import { ariaShortcut } from '../commands/keys'
import { BAR_COMMANDS } from './barCommands'
import { foldStage } from './barFold'
import { BrandMark } from './BrandMark'
import buttons from './buttons.module.css'
import { SettingsButton } from './SettingsButton'
import { useAppStore } from './store'
import { Tip } from './Tip'
import { boardCode } from './boardCode'
import styles from './TopBar.module.css'
import { useSidebarShown } from './ui'

/**
 * The bar folds by what it measures, not by the width of the window. It tries the loose layout first, then takes one step at a time
 * until nothing is cut and nothing spills out of the left side (see `foldStage`). The step is written on the element as `data-tight`,
 * so a measurement never waits for a render.
 */
function useFold(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    // A name is cut by the lack of room, not by its own largest width.
    const cut = () =>
      [...el.querySelectorAll<HTMLElement>('[data-cut]')].some((n) => {
        const cap = parseFloat(getComputedStyle(n).maxWidth)
        return n.scrollWidth > n.clientWidth + 0.5 && (Number.isNaN(cap) || n.offsetWidth < cap - 0.5)
      })
    const start = el.querySelector<HTMLElement>('[data-start]')
    const spills = () => !!start && start.scrollWidth > start.clientWidth + 0.5
    let frame = 0
    const fit = () => {
      frame = 0
      foldStage(
        () => ({ cut: cut(), spills: spills() }),
        (stage) => {
          if (stage === undefined) delete el.dataset['tight']
          else el.dataset['tight'] = stage
        },
      )
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(fit)
    }
    fit()
    const resize = new ResizeObserver(queue)
    resize.observe(el)
    const mutate = new MutationObserver(queue)
    mutate.observe(el, { childList: true, subtree: true, characterData: true })
    void document.fonts?.ready.then(queue)
    return () => {
      resize.disconnect()
      mutate.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [bar])
}

/** 48px high in both views and in every state: the name of the board and its places at the left, then Search, Send to agent, and the sidebar, shortcuts and settings. */
export function TopBar() {
  const barRef = useRef<HTMLElement>(null)
  useFold(barRef)
  const title = useAppStore((s) => s.board?.title)
  const open = useSidebarShown()
  const menu = useCommand(BAR_COMMANDS.search)
  const sidebar = useCommand(BAR_COMMANDS.sidebar)
  const shortcuts = useCommand(BAR_COMMANDS.shortcuts)
  const hasBoard = title !== undefined
  // A board is never in the state before the board code has loaded.
  const code = hasBoard ? boardCode() : undefined
  return (
    <header ref={barRef} className={styles.bar} data-top-bar="">
      <div className={styles.start} data-start>
        {code && hasBoard ? (
          <code.BoardStart title={title} />
        ) : (
          <div className={styles.brand}>
            <BrandMark size={16} />
            <span className={styles.wordmark}>Anatomy</span>
          </div>
        )}
      </div>
      <div className={styles.end}>
        <Tip label="Command menu" keys={menu.shortcut}>
          <button
            type="button"
            className={clsx(buttons.button, buttons.quiet, styles.search)}
            onClick={menu.run}
            data-command={menu.command.id}
            aria-description="Opens the command menu"
            aria-keyshortcuts={ariaShortcut(menu.command.keys?.[0])}
            aria-haspopup="dialog"
          >
            <MagnifyingGlass size={14} />
            <span className={styles.searchWord}>Search</span>
            {menu.shortcut && (
              <span className={styles.keys} aria-hidden="true">
                {menu.shortcut}
              </span>
            )}
          </button>
        </Tip>
        {code && <code.ReviewButton />}
        {code && <code.SendMenu className={styles.send} />}
        <div className={styles.cluster}>
          {hasBoard && (
            <Tip label={open ? 'Hide sidebar' : 'Show sidebar'} keys={sidebar.shortcut}>
              <button
                type="button"
                className={clsx(buttons.button, buttons.quiet, buttons.icon, styles.iconButton)}
                onClick={sidebar.run}
                data-command={sidebar.command.id}
                aria-keyshortcuts={ariaShortcut(sidebar.command.keys?.[0])}
                aria-label={open ? 'Hide sidebar' : 'Show sidebar'}
                aria-pressed={open}
                aria-controls={open ? 'sidebar' : undefined}
              >
                <SidebarSimple size={14} />
              </button>
            </Tip>
          )}
          <Tip label="Keyboard shortcuts" keys={shortcuts.shortcut}>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, buttons.icon, styles.iconButton)}
              onClick={shortcuts.run}
              data-command={shortcuts.command.id}
              aria-label="Keyboard shortcuts"
              aria-haspopup="dialog"
              aria-keyshortcuts={ariaShortcut(shortcuts.command.keys?.[0])}
            >
              <Keyboard size={14} />
            </button>
          </Tip>
          <SettingsButton className={styles.iconButton} />
        </div>
      </div>
    </header>
  )
}
