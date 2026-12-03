import { clsx } from 'clsx'
import { Search, X } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useCommands } from '../commands/context'
import { formatKeys, isMac } from '../commands/keys'
import { COMMANDS } from '../commands/list'
import type { Command } from '../commands/types'
import buttons from './buttons.module.css'
import { GESTURES } from './gestures'
import { Kbd } from './Kbd'
import styles from './ShortcutsDialog.module.css'

/** The sheet's sections, in order. A command lands in the section its group names, unless `sectionOf` says otherwise. */
const SECTIONS = ['General', 'Go to', 'Map', 'Selection', 'Tools', 'Walkthrough', 'Review', 'Overview'] as const
type Section = (typeof SECTIONS)[number]

const BY_GROUP: Partial<Record<Command['group'], Section>> = {
  Board: 'General',
  Help: 'General',
  'Go to': 'Go to',
  View: 'Map',
  Selection: 'Selection',
  Tools: 'Tools',
  Walkthrough: 'Walkthrough',
}

/** Filtering parts is the one Overview command that belongs in General. Every other `overview.` command is in Overview. */
function sectionOf(command: Command): Section | undefined {
  if (command.id === 'overview.filter') return 'General'
  if (command.id.startsWith('overview.')) return 'Overview'
  if (command.id === 'review.next' || command.id === 'review.previous') return 'Review'
  return BY_GROUP[command.group]
}

interface Row {
  label: string
  keys: string[]
}

/** The rows that no command owns: Escape is taken by four commands that each act in their own state, so one row speaks for them. */
const FIXED: Partial<Record<Section, readonly Row[]>> = {
  General: [{ label: 'Close or go back', keys: ['Esc'] }],
  // The page's own keys: J, K and the arrows walk the rows of the tables, and Enter opens the row.
  Overview: [
    { label: 'Next row', keys: [formatKeys('J', isMac), formatKeys('ArrowDown', isMac)] },
    { label: 'Previous row', keys: [formatKeys('K', isMac), formatKeys('ArrowUp', isMac)] },
    { label: 'Open on the map', keys: [formatKeys('Enter', isMac)] },
  ],
}

/** The keys of one command as printed for this platform. */
const printed = (command: Command, mac: boolean) => (command.sheetKeys?.(mac) ?? command.keys ?? []).map((k) => formatKeys(k, mac))

export interface ShortcutsDialogProps {
  open: boolean
  onClose: () => void
}

/**
 * Every shortcut, listed from the command list, so the sheet cannot go stale.
 * It shows the shortcuts of every context, not only the ones that work now.
 */
export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const { context } = useCommands()
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  // A close the sheet made itself, because `open` turned false. Its `close` event comes a task later, and by then the sheet may have been opened again.
  const closedByProp = useRef(false)

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    if (open && !el.open) {
      if (typeof el.showModal === 'function') el.showModal()
      else el.setAttribute('open', '')
      // The browser would focus the search field. The sheet is there to be read, so the list takes the focus, with no ring until the user tabs.
      if (list.current) {
        list.current.dataset.opened = ''
        list.current.focus()
      }
    } else if (!open && el.open) {
      if (typeof el.close === 'function') {
        closedByProp.current = true
        el.close()
      } else el.removeAttribute('open')
    }
  }, [open])

  // The rows are built when the sheet opens: a modal dialog does not change the state under it.
  const sections = useMemo(() => {
    const grouped = new Map<Section, Row[]>(SECTIONS.map((s) => [s, [...(FIXED[s] ?? [])]]))
    if (!open) return grouped
    const ctx = context()
    for (const command of COMMANDS) {
      if (!command.keys?.length || command.sheet === false) continue
      // `available` asks whether a command would do something here at all, such as a walk step with nowhere to go. A walk step asks about the selection, which the sheet does not care about.
      if (!command.id.startsWith('walk.') && command.available?.(ctx) === false) continue
      const section = sectionOf(command)
      if (!section) continue
      const row = { label: command.label, keys: printed(command, isMac) }
      // A fixed row sits after the commands of its section.
      const rows = grouped.get(section)
      rows?.splice(rows.length - (FIXED[section]?.length ?? 0), 0, row)
    }
    return grouped
  }, [context, open])

  const q = query.trim().toLowerCase()
  const matches = (row: Row) => q === '' || row.label.toLowerCase().includes(q) || row.keys.some((k) => k.toLowerCase().includes(q))
  const shown = SECTIONS.map((name) => ({ name, rows: (sections.get(name) ?? []).filter(matches) })).filter((s) => s.rows.length > 0)
  const gestures = GESTURES.filter((g) => q === '' || g.label.toLowerCase().includes(q) || g.hint(isMac).toLowerCase().includes(q))
  const none = open && shown.length === 0 && gestures.length === 0

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="shortcuts-title"
      onClose={() => {
        setQuery('')
        // Tell the owner only about a close it did not ask for, such as Esc. A late event for its own close must not shut a sheet that opened again.
        if (closedByProp.current) closedByProp.current = false
        else onClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose()
      }}
    >
      <div className={styles.head}>
        <h2 id="shortcuts-title" className={styles.title}>
          Keyboard shortcuts
        </h2>
        <label className={styles.filter}>
          <Search size={14} strokeWidth={1.5} aria-hidden="true" />
          <input
            ref={search}
            type="search"
            name="shortcut-search"
            placeholder="Find a shortcut"
            aria-label="Find a shortcut"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.icon)} onClick={onClose} aria-label="Close">
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      {/* The list scrolls, so the keyboard needs a way in to scroll it. */}
      <div
        ref={list}
        className={styles.scroll}
        tabIndex={0}
        role="region"
        aria-label="Shortcuts"
        onBlur={(event) => delete event.currentTarget.dataset.opened}
        onKeyDown={(event) => {
          // Typing searches. The field has the focus before the letter arrives, so it takes the letter. Space still scrolls.
          if (event.key.length !== 1 || event.key === ' ' || event.metaKey || event.ctrlKey || event.altKey) return
          if (event.key === '/') event.preventDefault()
          search.current?.focus()
        }}
      >
        <div className={styles.cols}>
          {shown.map(({ name, rows }) => (
            <section key={name} className={styles.section} aria-labelledby={`shortcuts-${name}`}>
              <h3 id={`shortcuts-${name}`} className={styles.heading}>
                {name}
              </h3>
              <ul className={styles.rows}>
                {rows.map((row) => (
                  <li key={row.label + row.keys.join()} className={styles.row}>
                    <span className={styles.label}>{row.label}</span>
                    <span className={styles.keys}>
                      {row.keys.map((k, i) => (
                        <Fragment key={k}>
                          {i > 0 && <span className={styles.or}>or</span>}
                          <Kbd>{k}</Kbd>
                        </Fragment>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {gestures.length > 0 && (
            <section className={clsx(styles.section, styles.wide)} aria-labelledby="shortcuts-mouse">
              <h3 id="shortcuts-mouse" className={styles.heading}>
                Mouse and trackpad
              </h3>
              <ul className={styles.rows}>
                {gestures.map((g) => (
                  <li key={g.label} className={styles.row}>
                    <span className={styles.label}>{g.label}</span>
                    <span className={styles.hint}>{g.hint(isMac)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {none && <p className={styles.none}>{`No shortcut matches "${query.trim()}".`}</p>}
      </div>
    </dialog>
  )
}
