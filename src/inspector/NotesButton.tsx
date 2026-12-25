import { clsx } from 'clsx'
import { useEffect } from 'react'
import { BAR_COMMANDS } from '../app/barCommands'
import buttons from '../app/buttons.module.css'
import { closeNotes } from '../app/stepBack'
import { useAppStoreApi } from '../app/store'
import { Tip } from '../app/Tip'
import { useSidebarShown, useUi, useUiApi } from '../app/ui'
import { useCommand } from '../commands/context'
import { ariaShortcut } from '../commands/keys'
import { toActOn } from '../feedback/sections'
import { notesScript, sendFootScript } from './loadNotes'
import styles from './NotesButton.module.css'
import { useNoteSections } from './useNoteSections'

/**
 * The way to the notes, from the bar: a press shows their page in the panel, and the next one goes back to the details. Its
 * number is what the user can act on: new answers, and notes that are not sent.
 */
export function NotesButton({ className }: { className?: string | undefined }) {
  const ui = useUiApi()
  const store = useAppStoreApi()
  const command = useCommand(BAR_COMMANDS.notes)
  // A panel that is hidden shows no page, so a press brings it back.
  const shown = useSidebarShown()
  const showing = useUi((u) => u.tab === 'notes') && shown
  const found = useNoteSections()
  // The page is a script of its own. It is asked for as soon as there is a board, so the first press has it ready.
  useEffect(() => {
    void notesScript.load()
    void sendFootScript.load()
  }, [])
  if (!found) return null
  const { count, words } = toActOn(found.sections)
  return (
    <Tip label="Notes" keys={command.shortcut}>
      <button
        type="button"
        className={clsx(buttons.button, styles.notes, className)}
        aria-pressed={showing}
        aria-keyshortcuts={ariaShortcut(command.command.keys?.[0])}
        data-notes-button=""
        data-command={command.command.id}
        onClick={() => {
          if (showing) return closeNotes(ui, store.getState().selection)
          ui.setTab('notes')
          ui.setSidebarOpen(true)
        }}
      >
        Notes
        {count > 0 && (
          <>
            {' '}
            <span className={styles.count}>{count}</span> <span className="sr-only">({words})</span>
          </>
        )}
      </button>
    </Tip>
  )
}
