import { clsx } from 'clsx'
import { DownloadSimple, X } from '../icons/icons'
import { useEffect, useRef, useState } from 'react'
import { copyPromptAndFiles } from './agentFiles'
import { AGENT_PROMPT, FIRST_BOARD_PROMPT } from './agentPrompts'
import { AppToaster } from './AppToaster'
import { formatKeys } from '../commands/keys'
import { bridgeToken } from '../workspace/bridge'
import guideText from '../../docs/authoring-guide.md?raw'
import schemaText from '../../schema/board.v1.schema.json?raw'
import { closeOnBackdrop } from './backdrop'
import buttons from './buttons.module.css'
import { handBack, keepTab } from './dialogFocus'
import styles from './HowToDialog.module.css'
import { Tip } from './Tip'
import { useCopied } from './useCopied'
import { useWorkspace } from './workspaceContext'

// The steps of the welcome are below its first screen, so they come with this script and not with the first one.
export { Steps } from './Steps'

const DIALOG_TOASTER = 'how-to'

/**
 * How to make a board, in the same three steps as the start screen. With a repository folder open, the agent reads the
 * guide that Copy prompt writes into the folder, so the prompt is the short one and nothing is downloaded. Otherwise the
 * agent gets the guide and the schema as files, and the last step runs the `anatomy` command in the project folder.
 */
export function HowToDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { folder, writeFolderFile } = useWorkspace()
  const inFolder = folder !== undefined && folder.state !== 'gone'
  const text = inFolder ? FIRST_BOARD_PROMPT : AGENT_PROMPT
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState(false)
  const { icon, said, copied } = useCopied()
  const prompt = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    if (open && !el.open) {
      if (typeof el.showModal === 'function') el.showModal()
      else el.setAttribute('open', '')
    } else if (!open && el.open) {
      if (typeof el.close === 'function') el.close()
      else el.removeAttribute('open')
      handBack(el)
    }
  }, [open])

  /** The clipboard first, and when it is blocked, the visible text selected and copied. */
  async function copyText() {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      const area = prompt.current
      if (!area) return false
      area.focus()
      area.select()
      try {
        return document.execCommand('copy')
      } catch {
        return false
      }
    }
  }

  async function copy() {
    // In a folder the guide the short prompt points at goes into the folder, as Copy prompt on the start screen does.
    // A modal dialog sits above the page, so the toast has its own toaster inside it.
    const toasterId = DIALOG_TOASTER
    const ok = inFolder ? await copyPromptAndFiles(copyText(), writeFolderFile, { toasterId }) : await copyText()
    setFailed(!ok)
    if (ok) copied()
  }

  function download(text: string, name: string, type: string) {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.append(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="howto-title"
      onKeyDown={keepTab}
      onClose={(event) => {
        handBack(event.currentTarget)
        setFailed(false)
        onClose()
      }}
      {...closeOnBackdrop(onClose)}
    >
      <div className={styles.body}>
        <div className={styles.head}>
          <h2 id="howto-title" className={styles.title}>
            How to make a board
          </h2>
          <Tip label="Close" keys="Esc" container={dialog}>
            <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.icon)} onClick={onClose} aria-label="Close">
              <X size={14} />
            </button>
          </Tip>
        </div>

        {inFolder ? (
          <ol className={styles.steps}>
            <li>Copy the prompt, and finish it with what to explain.</li>
            <li>Give it to your agent in the {folder.name} folder.</li>
            <li>The map opens here when the agent is done.</li>
          </ol>
        ) : (
          <>
            <ol className={styles.steps}>
              <li>Give your agent the guide and the schema.</li>
              <li>Give it the prompt, and say what to explain.</li>
              <li>
                {bridgeToken() === undefined ? 'Install Anatomy on your computer, then run ' : 'Run '}
                <code className={styles.path}>anatomy</code> in your project to open the map.
              </li>
            </ol>
            <div className={styles.row}>
              <button
                type="button"
                className={buttons.button}
                aria-label="Download the guide"
                onClick={() => download(guideText, 'authoring-guide.md', 'text/markdown')}
              >
                <DownloadSimple size={14} />
                Guide
              </button>
              <button
                type="button"
                className={buttons.button}
                aria-label="Download the schema"
                onClick={() => download(schemaText, 'board.v1.schema.json', 'application/json')}
              >
                <DownloadSimple size={14} />
                Schema
              </button>
            </div>
          </>
        )}

        <div className={styles.field}>
          <div className={styles.sizer} data-text={text}>
            <textarea
              aria-label="Prompt for your agent"
              name="agent-prompt"
              ref={prompt}
              className={styles.prompt}
              readOnly
              rows={inFolder ? 2 : 15}
              value={text}
            />
          </div>
          <div className={clsx(styles.row, styles.action)}>
            <button type="button" className={clsx(buttons.button, buttons.primary, buttons.large)} onClick={() => void copy()}>
              {icon}
              Copy prompt
            </button>
            {/* In a folder a message says what happened, which is read out already. */}
            {!inFolder && said}
            <span role="status" className={styles.status}>
              {failed && `Could not copy. Press ${formatKeys('Mod+C')}.`}
            </span>
          </div>
        </div>
      </div>
      <AppToaster id={DIALOG_TOASTER} />
    </dialog>
  )
}
