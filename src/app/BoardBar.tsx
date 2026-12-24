import { clsx } from 'clsx'
import { CaretDown, ListDashes, MapTrifold } from '../icons/icons'
import type { IconComponent } from '../icons/Icon'
import { forwardRef, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent } from 'react'
import { useCommand } from '../commands/context'
import { BAR_COMMANDS } from './barCommands'
import { BrandMark } from './BrandMark'
import buttons from './buttons.module.css'
import { OpenMenu } from './OpenMenu'
import { SaveStatus } from './SaveStatus'
import { SelectionTrail } from './SelectionTrail'
import { shortTitle } from './shortTitle'
import { useAppStore } from './store'
import { Tip } from './Tip'
import styles from './TopBar.module.css'
import { useUi, useUiApi } from './ui'
import type { View } from './view'
import { showView } from './viewActions'
import { useWorkspace } from './workspaceContext'

// The part of the top bar that shows only with a board. It is part of the board code (`boardScript`), so the start screen does not carry it.

interface NameTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  title: string
  source: string
  /** Whether the bar shows only a part of the title. */
  cut: boolean
  onMeasured: (cut: boolean) => void
}

/** The trigger of the board menu: the mark, the name of the board and a chevron. It passes the props the popover gives it to the button. */
const NameTrigger = forwardRef<HTMLButtonElement, NameTriggerProps>(function NameTrigger({ title: boardTitle, source, cut, onMeasured, ...props }, ref) {
  const name = useRef<HTMLSpanElement>(null)
  const shown = shortTitle(boardTitle)
  // The words are cut to a length, and the bar cuts them again where it has no room.
  const measure = () => {
    const el = name.current
    onMeasured(shown !== boardTitle || (!!el && el.scrollWidth > el.clientWidth + 0.5))
  }
  return (
    <Tip label={cut ? `${boardTitle} (${source})` : source} side="bottom">
      <button
        {...props}
        ref={ref}
        type="button"
        className={clsx(buttons.button, buttons.quiet, styles.name)}
        aria-label={boardTitle}
        aria-description={`From ${source}`}
        data-board-menu=""
        onPointerEnter={measure}
        onFocus={measure}
      >
        <span className={styles.wordmark}>
          <BrandMark />
          <span ref={name} className={styles.nameText} data-cut dir="auto">
            {shown}
          </span>
        </span>
        <CaretDown className={styles.chevron} size={12} />
      </button>
    </Tip>
  )
})

/** The name of the board. It opens every way to open a board, and its hint says where the board comes from: a folder, a file or an example. */
function BoardMenu({ title }: { title: string }) {
  const { folder, origin } = useWorkspace()
  const [cut, setCut] = useState(false)
  const source = origin === 'folder' && folder ? folder.name : origin === 'example' ? 'Example' : 'Local file'
  return <OpenMenu title={cut ? title : undefined} trigger={<NameTrigger title={title} source={source} cut={cut} onMeasured={setCut} />} />
}

const PLACES: readonly { view: View; label: string; Icon: IconComponent; command: 'view.map' | 'view.overview' }[] = [
  { view: 'map', label: 'Map', Icon: MapTrifold, command: BAR_COMMANDS.map },
  { view: 'overview', label: 'Overview', Icon: ListDashes, command: BAR_COMMANDS.overview },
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
      {PLACES.map(({ view: place, label, Icon, command }, index) => (
        <Tip key={place} label={label} keys={keys[place]} side="bottom">
          <button
            ref={(el) => {
              refs.current[place] = el
            }}
            type="button"
            aria-current={place === view ? 'page' : undefined}
            className={clsx(buttons.button, buttons.quiet, styles.tab)}
            data-place={place}
            data-command={command}
            onClick={() => place !== view && showView(ui, boardId, place)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <Icon size={14} />
            <span className={styles.label} data-text={label}>
              <span>{label}</span>
            </span>
          </button>
        </Tip>
      ))}
    </nav>
  )
}

/** The left side of the bar with a board: its name, the places, the selection and the save status. */
export function BoardStart({ title }: { title: string }) {
  const view = useUi((u) => u.view)
  return (
    <>
      <BoardMenu title={title} />
      <Places />
      <SelectionTrail />
      <div className={styles.save}>
        <SaveStatus />
      </div>
      {view !== 'overview' && <h1 className="sr-only">{title}</h1>}
    </>
  )
}
