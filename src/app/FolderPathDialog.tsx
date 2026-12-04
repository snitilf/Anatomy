import { clsx } from 'clsx'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { STOPPED_MESSAGE, type OpenFailure, type OpenPath } from '../workspace/bridge'
import type { Folder } from '../workspace/folder'
import buttons from './buttons.module.css'
import styles from './FolderPathDialog.module.css'
import { Modal } from './Modal'
import modal from './Modal.module.css'

const MESSAGES: Record<OpenFailure, string> = {
  missing: 'No folder at that path.',
  'not-a-folder': 'That path is a file, not a folder.',
  'not-absolute': 'Type the full path.',
  denied: 'Anatomy has no permission to read that folder.',
  stopped: STOPPED_MESSAGE,
}

/**
 * Where the user types the path of a project folder, for a page that has no folder picker but has a bridge.
 * `done` gets the folder once it opened, or `undefined` when the user cancels. A refusal shows under the field.
 */
export function FolderPathDialog({ open, done }: { open: OpenPath; done: (folder: Folder | undefined) => void }) {
  const [path, setPath] = useState('')
  const [failure, setFailure] = useState<OpenFailure | undefined>()
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const fieldId = useId()
  const noteId = useId()

  useEffect(() => {
    alive.current = true
    // Focus lands here by itself, so no ring is drawn until the person moves: the line of the field still says where focus is.
    if (field.current) field.current.dataset['opened'] = ''
    field.current?.focus()
    return () => {
      alive.current = false
    }
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || path.trim() === '') return
    setBusy(true)
    setFailure(undefined)
    const result = await open(path.trim())
    if (!alive.current) return
    if (typeof result === 'string') {
      setFailure(result)
      setBusy(false)
      // The button that was pressed is off for a moment, so focus goes back to the field with its text.
      requestAnimationFrame(() => field.current?.focus())
      return
    }
    done(result)
  }

  return (
    <Modal title="Open folder" onCancel={() => done(undefined)}>
      <form onSubmit={(event) => void submit(event)} noValidate>
        <label className={styles.label} htmlFor={fieldId}>
          Folder path
        </label>
        <input
          ref={field}
          id={fieldId}
          className={styles.input}
          type="text"
          name="folder-path"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={path}
          onBlur={(event) => delete event.currentTarget.dataset['opened']}
          aria-invalid={failure !== undefined}
          aria-describedby={noteId}
          onChange={(event) => {
            setPath(event.target.value)
            setFailure(undefined)
          }}
        />
        <div id={noteId} className={styles.note}>
          {failure ? (
            <p role="alert" className={styles.error}>
              {MESSAGES[failure]}
            </p>
          ) : (
            <p className={styles.hint}>The full path of your project, for example ~/code/shop.</p>
          )}
        </div>
        <div className={modal.actions}>
          <button type="button" className={buttons.button} onClick={() => done(undefined)}>
            Cancel
          </button>
          <button type="submit" className={clsx(buttons.button, buttons.primary)} disabled={busy || path.trim() === ''}>
            Open
          </button>
        </div>
      </form>
    </Modal>
  )
}
