import { clsx } from 'clsx'
import { ChevronDown, Keyboard, LayoutList, Map as MapIcon, PanelRight, Search, type LucideIcon } from 'lucide-react'
import { forwardRef, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type RefObject } from 'react'
import { useCommand } from '../commands/context'
import { ariaShortcut } from '../commands/keys'
import { BAR_COMMANDS } from './barCommands'
import { foldStage } from './barFold'
import { BrandMark } from './BrandMark'
import buttons from './buttons.module.css'
import { OpenMenu } from './OpenMenu'
import { SaveStatus } from './SaveStatus'
import { SelectionTrail } from './SelectionTrail'
import { ReviewButton } from '../inspector/ReviewButton'
import { SendMenu } from './SendMenu'
import { SettingsButton } from './SettingsButton'
import { useAppStore } from './store'
import { Tip } from './Tip'
import styles from './TopBar.module.css'
import { useSidebarShown, useUi, useUiApi } from './ui'
import type { View } from './view'
import { showView } from './viewActions'
import { useWorkspace } from './workspaceContext'

/** The trigger of the board menu: the mark, the name of the board and a chevron. It passes the props the popover gives it to the button. */
const NameTrigger = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { title: string; source: string }>(function NameTrigger(
  { title: boardTitle, source, ...props },
  ref,
) {
  const name = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  const measure = () => {
    const el = name.current
    setCut(!!el && el.scrollWidth > el.clientWidth + 0.5)
  }
  return (
    <Tip label={cut ? `${boardTitle} (${source})` : source} side="bottom">
      <button
        {...props}
        ref={ref}
        type="button"
        className={clsx(buttons.button, buttons.quiet, styles.name)}
        aria-description={`From ${source}`}
        data-board-menu=""
        onPointerEnter={measure}
        onFocus={measure}
      >
        <BrandMark size={16} />
        <span ref={name} className={styles.nameText} data-cut dir="auto">
          {boardTitle}
        </span>
        <ChevronDown className={styles.chevron} size={12} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </Tip>
  )
})

/** The name of the board. It opens every way to open a board, and its hint says where the board comes from: a folder, a file or an example. */
function BoardMenu({ title }: { title: string }) {
  const { folder, origin } = useWorkspace()
  const source = origin === 'folder' && folder ? folder.name : origin === 'example' ? 'Example' : 'Local file'
  return <OpenMenu trigger={<NameTrigger title={title} source={source} />} />
}

const PLACES: readonly { view: View; label: string; Icon: LucideIcon; command: 'view.map' | 'view.overview' }[] = [
  { view: 'map', label: 'Map', Icon: MapIcon, command: BAR_COMMANDS.map },
  { view: 'overview', label: 'Overview', Icon: LayoutList, command: BAR_COMMANDS.overview },
]

/**
 * The places of the board: the Map and the Overview. They are buttons in a navigation, and the one in front has `aria-current`.
 * The room of the medium weight is kept from the start, so nothing moves when the place changes.
 */
function Places() {
  const ui = useUiApi()
  const view = useUi((u) => u.view)
  const boardId = useAppStore((s) => s.board?.id)
  const toMap = useCommand(BAR_COMMANDS.map)
  const toOverview = useCommand(BAR_COMMANDS.overview)
  const refs = useRef<Partial<Record<View, HTMLButtonElement | null>>>({})
  const keys: Record<View, string | undefined> = { map: toMap.shortcut, overview: toOverview.shortcut }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const last = PLACES.length - 1
    const to =
      event.key === 'ArrowRight'
        ? (index + 1) % PLACES.length
        : event.key === 'ArrowLeft'
          ? (index + last) % PLACES.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : undefined
    const next = to === undefined ? undefined : PLACES[to]
    if (!next) return
    event.preventDefault()
    refs.current[next.view]?.focus()
  }

  return (
    <nav aria-label="Places" className={styles.tabs} data-places="">
      {PLACES.map(({ view: place, label, Icon }, index) => (
        <Tip key={place} label={label} keys={keys[place]} side="bottom">
          <button
            ref={(el) => {
              refs.current[place] = el
            }}
            type="button"
            aria-current={place === view ? 'page' : undefined}
            className={clsx(buttons.button, buttons.quiet, styles.tab)}
            data-place={place}
            onClick={() => place !== view && showView(ui, boardId, place)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
            <span className={styles.label} data-text={label}>
              <span>{label}</span>
            </span>
          </button>
        </Tip>
      ))}
    </nav>
  )
}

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
  const view = useUi((u) => u.view)
  const menu = useCommand(BAR_COMMANDS.search)
  const sidebar = useCommand(BAR_COMMANDS.sidebar)
  const shortcuts = useCommand(BAR_COMMANDS.shortcuts)
  const hasBoard = title !== undefined
  return (
    <header ref={barRef} className={styles.bar} data-top-bar="">
      <div className={styles.start} data-start>
        {hasBoard ? (
          <>
            <BoardMenu title={title} />
            <Places />
            <SelectionTrail />
            <div className={styles.save}>
              <SaveStatus />
            </div>
            {view !== 'overview' && <h1 className="sr-only">{title}</h1>}
          </>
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
            aria-description="Opens the command menu"
            aria-keyshortcuts={ariaShortcut(menu.command.keys?.[0])}
            aria-haspopup="dialog"
          >
            <Search size={14} strokeWidth={1.5} aria-hidden="true" />
            <span className={styles.searchWord}>Search</span>
            {menu.shortcut && (
              <span className={styles.keys} aria-hidden="true">
                {menu.shortcut}
              </span>
            )}
          </button>
        </Tip>
        {hasBoard && <ReviewButton />}
        {hasBoard && <SendMenu className={styles.send} />}
        <div className={styles.cluster}>
          {hasBoard && (
            <Tip label={open ? 'Hide sidebar' : 'Show sidebar'} keys={sidebar.shortcut}>
              <button
                type="button"
                className={clsx(buttons.button, buttons.quiet, buttons.icon, styles.iconButton)}
                onClick={sidebar.run}
                aria-label={open ? 'Hide sidebar' : 'Show sidebar'}
                aria-pressed={open}
                aria-controls={open ? 'sidebar' : undefined}
              >
                <PanelRight size={14} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </Tip>
          )}
          <Tip label="Keyboard shortcuts" keys={shortcuts.shortcut}>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, buttons.icon, styles.iconButton)}
              onClick={shortcuts.run}
              aria-label="Keyboard shortcuts"
              aria-haspopup="dialog"
              aria-keyshortcuts={ariaShortcut(shortcuts.command.keys?.[0])}
            >
              <Keyboard size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
          <SettingsButton className={styles.iconButton} />
        </div>
      </div>
    </header>
  )
}
