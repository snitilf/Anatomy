import { clsx } from 'clsx'
import { useContext, useEffect, useRef, useState } from 'react'
import { writeAgentFiles } from '../app/agentFiles'
import { downloadedPrompt, SEND_PROMPT } from '../app/agentPrompts'
import buttons from '../app/buttons.module.css'
import { copyText } from '../app/clipboard'
import { useDrafts } from '../app/drafts'
import { focusByHand } from '../app/drawerFocus'
import { downloadText } from '../app/download'
import { useAppDispatch, useAppStoreApi } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { useWorkspace } from '../app/workspaceContext'
import { CameraSlotContext } from '../canvas/cameraContext'
import { buildFeedback, serializeFeedback, unsentCount } from '../feedback/build'
import { newId } from '../layer/edits'
import { StatusGlyph } from '../status/StatusGlyph'
import { STOPPED_MESSAGE } from '../workspace/bridge'
import { draftsOf } from './draftsOf'
import { usePanel } from './panelContext'
import styles from './SendFoot.module.css'
import { useNoteSections } from './useNoteSections'

const WHEN = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** What the last press on Send did. A send that worked is named by its ID, so what it says goes with the send it is about. */
type Outcome = { kind: 'sent'; id: string; count: number; downloaded: boolean } | { kind: 'failed' }

/**
 * The foot of the page of the notes: Send, with what goes along with it and what stays. A send copies the prompt first, while
 * the press still allows it, then writes `.anatomy/feedback.json` (or downloads feedback.json for a board opened as a file),
 * then records the send. It is built from the notes as they are at the press, also when a failed one is tried again.
 */
export function SendFoot() {
  const store = useAppStoreApi()
  const dispatch = useAppDispatch()
  const ui = useUiApi()
  const camera = useContext(CameraSlotContext)
  const { headingRef } = usePanel()
  const { origin, folder, writeFolderFile, stopped } = useWorkspace()
  const { drafts } = useDrafts()
  const found = useNoteSections()
  const [outcome, setOutcome] = useState<Outcome>()
  /** Whether the browser took the last copy. Without it the prompt is shown, to be selected by hand. */
  const [copied, setCopied] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const sendRef = useRef<HTMLButtonElement>(null)
  const sentRef = useRef<HTMLDivElement>(null)

  // The shortcut of Send leads here with the focus on the button, so Enter sends. With nothing to send, the title has it.
  const asked = useUi((u) => u.sendAsked)
  useEffect(() => {
    if (!asked) return
    ui.takeSendAsked()
    requestAnimationFrame(() => focusByHand(sendRef.current ?? headingRef.current))
  }, [asked, ui, headingRef])
  // The button that was pressed is gone after a send, so the focus moves to what it did.
  useEffect(() => {
    if (outcome?.kind === 'sent') sentRef.current?.focus({ preventScroll: true })
  }, [outcome])

  const { board, layer } = store.getState()
  if (!found || !board || !layer) return null
  const { draft, sections } = found
  const count = unsentCount(draft)
  const again = draft.again.length
  const left = sections.wordless.length + draftsOf(drafts, layer, sections).length
  const inFolder = origin === 'folder' && folder?.state === 'open'
  const prompt = inFolder ? SEND_PROMPT : downloadedPrompt(board.title)
  // The agent has written since, or the send was undone: what was said about it is over.
  const sent = outcome?.kind === 'sent' && layer.sent?.feedbackId === outcome.id && board.revision <= layer.sent.baseRevision ? outcome : undefined
  if (count === 0 && !layer.sent) return null

  /** Writes the feedback, or downloads it, and records the send once it is out. */
  async function deliver(download: boolean): Promise<Outcome | undefined> {
    const { board: b, layer: l } = store.getState()
    if (!b || !l) return undefined
    const { feedback, sent: record } = buildFeedback(b, l, { id: newId('feedback'), now: new Date(), scene: camera.get()?.scene() })
    const json = serializeFeedback(feedback)
    if (download) {
      try {
        downloadText('feedback.json', json)
      } catch {
        return { kind: 'failed' }
      }
    } else {
      await writeAgentFiles(writeFolderFile)
      if (!(await writeFolderFile('feedback.json', json))) return { kind: 'failed' }
    }
    dispatch({ type: 'feedbackSent', sent: record })
    return { kind: 'sent', id: record.feedbackId, count: feedback.items.length + feedback.withdrawn.length, downloaded: download }
  }

  async function send(download = !inFolder) {
    if (busy) return
    setBusy(true)
    // The copy starts inside the press, where the browser still allows it.
    const copying = copyText(prompt)
    try {
      const done = await deliver(download)
      setCopied(await copying)
      setOutcome(done)
    } finally {
      setBusy(false)
    }
  }

  const showLeft = () => {
    ui.showGroup('unfinished')
    requestAnimationFrame(() => document.querySelector('[aria-label="Sidebar"] section[aria-label="Not finished"]')?.scrollIntoView({ block: 'nearest' }))
  }

  const well = copied === false && (
    <p className={styles.prompt} aria-label="Prompt">
      {prompt}
    </p>
  )

  if (outcome?.kind === 'failed' && count + again > 0)
    return (
      <div className={styles.foot}>
        <p className={styles.error} role="alert">
          {inFolder ? (stopped ? STOPPED_MESSAGE : 'Could not write .anatomy/feedback.json.') : 'Could not download feedback.json.'}
        </p>
        <div className={styles.actions}>
          <button type="button" className={buttons.button} disabled={busy} onClick={() => void send()}>
            Try again
          </button>
          {inFolder && (
            <button type="button" className={clsx(buttons.button, buttons.quiet)} disabled={busy} onClick={() => void send(true)}>
              Download instead
            </button>
          )}
        </div>
      </div>
    )

  if (count > 0)
    return (
      <div className={styles.foot}>
        <div className={styles.row}>
          <div className={styles.says}>
            <p>Copies a prompt for your agent.</p>
            {again > 0 && <p>{`Includes ${again} already sent, not answered.`}</p>}
            {left > 0 && (
              <button type="button" className={clsx(buttons.button, buttons.link, buttons.small, styles.left)} onClick={showLeft}>
                {`Leaves out ${left} not finished`}
              </button>
            )}
          </div>
          <button ref={sendRef} type="button" className={clsx(buttons.button, buttons.primary, buttons.large)} disabled={busy} onClick={() => void send()}>
            {inFolder ? `Send ${count} to agent` : `Download ${count} for agent`}
          </button>
        </div>
      </div>
    )

  let head
  if (sent)
    head = (
      <>
        <p className={styles.heading}>{copied === false ? 'Copy this prompt for your agent.' : 'Prompt copied. Paste it to your agent.'}</p>
        <p className={styles.sent}>
          <StatusGlyph state="sent" />
          {sent.count === 1 ? 'Sent 1 item' : `Sent ${sent.count} items`}
          {sent.downloaded && '. feedback.json is in your downloads.'}
        </p>
      </>
    )
  else if (again > 0)
    head = (
      <>
        <p className={styles.heading}>{again === 1 ? 'Waiting for 1 answer.' : `Waiting for ${again} answers.`}</p>
        <p>Paste the prompt to your agent if you have not yet.</p>
      </>
    )
  else
    head = (
      <>
        <p className={styles.heading}>Nothing new to send.</p>
        {layer.sent && <p>Last sent {WHEN.format(new Date(layer.sent.at))}.</p>}
      </>
    )
  return (
    <div className={styles.foot}>
      <div ref={sentRef} className={styles.says} role="status" tabIndex={-1}>
        {head}
      </div>
      {well}
      <div className={styles.actions}>
        <button type="button" className={buttons.button} onClick={() => void copyText(prompt).then(setCopied)}>
          Copy prompt
        </button>
        {again > 0 && !sent && (
          <button type="button" className={clsx(buttons.button, buttons.quiet)} disabled={busy} onClick={() => void send()}>
            {inFolder ? 'Send again' : 'Download again'}
          </button>
        )}
      </div>
    </div>
  )
}
