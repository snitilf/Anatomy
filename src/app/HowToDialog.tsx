import { clsx } from 'clsx'
import { Copy, Download, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { copyPromptAndFiles } from './agentFiles'
import { AGENT_PROMPT, FIRST_BOARD_PROMPT } from './agentPrompts'
import { AppToaster } from './AppToaster'
import guideText from '../../docs/authoring-guide.md?raw'
import schemaText from '../../schema/board.v1.schema.json?raw'
import buttons from './buttons.module.css'
import styles from './HowToDialog.module.css'
import { Tip } from './Tip'
import { bridgeToken } from '../workspace/bridge'
import { useWorkspace } from './workspaceContext'

const DIALOG_TOASTER = 'how-to'

/**
 * How to make a board, in the same three steps as the start screen. With a repository folder open, the agent reads the
 * guide that Copy prompt writes into the folder, so the prompt is the short one and nothing is downloaded. Otherwise the
 * agent gets the guide and the schema as files, and the last step opens the project folder where the browser can, or
 * the file it wrote.
 */
export function HowToDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { folder, canOpenFolder, writeFolderFile } = useWorkspace()
  const inFolder = folder !== undefined && folder.state !== 'reopen'
  const text = inFolder ? FIRST_BOARD_PROMPT : AGENT_PROMPT
  // The hosted copy has no server of its own, so the command does nothing for it. A page of the local server holds a bridge token.
  const hasServer = bridgeToken() !== undefined
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState(false)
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
    if (ok && !inFolder) toast('Copied', { toasterId })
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
      onClose={() => {
        setFailed(false)
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose()
      }}
    >
      <div className={styles.body}>
        <div className={styles.head}>
          <h2 id="howto-title" className={styles.title}>
            How to make a board
          </h2>
          <Tip label="Close" container={dialog}>
            <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.icon)} onClick={onClose} aria-label="Close">
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tip>
        </div>

        {inFolder ? (
          <ol className={styles.steps}>
            <li>Copy the prompt and finish the sentence with what to explain.</li>
            <li>Give it to your agent in the {folder.name} folder.</li>
            <li>
              The map opens here when it writes <code className={styles.path}>.anatomy/board.json</code>.
            </li>
          </ol>
        ) : (
          <>
            <ol className={styles.steps}>
              <li>Give your agent the guide and the schema.</li>
              <li>Paste the prompt below and say what you want explained. The agent asks a few questions first.</li>
              {canOpenFolder ? (
                <li>
                  It writes <code className={styles.path}>.anatomy/board.json</code> in your project. Open the project folder here
                  {hasServer && (
                    <>
                      , or run <code className={styles.path}>anatomy</code> in it on your computer
                    </>
                  )}
                  .
                </li>
              ) : (
                <li>Save the JSON it writes, then open that file here.</li>
              )}
            </ol>
            <div className={styles.row}>
              <button type="button" className={buttons.button} onClick={() => download(guideText, 'authoring-guide.md', 'text/markdown')}>
                <Download size={14} strokeWidth={1.5} aria-hidden="true" />
                Download the guide
              </button>
              <button type="button" className={buttons.button} onClick={() => download(schemaText, 'board.v1.schema.json', 'application/json')}>
                <Download size={14} strokeWidth={1.5} aria-hidden="true" />
                Download JSON Schema
              </button>
            </div>
          </>
        )}

        <div className={styles.field}>
          <label className={styles.label} htmlFor="agent-prompt">
            Prompt for your agent
          </label>
          <textarea id="agent-prompt" name="agent-prompt" ref={prompt} className={styles.prompt} readOnly rows={inFolder ? 2 : 15} value={text} />
          <div className={clsx(styles.row, styles.action)}>
            <button type="button" className={clsx(buttons.button, buttons.primary, buttons.large)} onClick={() => void copy()}>
              <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
              Copy prompt
            </button>
            <span role="status" className={styles.status}>
              {failed && 'Could not copy. Select the text and copy it.'}
            </span>
          </div>
        </div>
      </div>
      <AppToaster id={DIALOG_TOASTER} />
    </dialog>
  )
}
