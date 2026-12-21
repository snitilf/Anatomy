import { clsx } from 'clsx'
import { Copy } from 'lucide-react'
import { useState, type RefObject } from 'react'
import type { FeedbackDraft } from '../feedback/build'
import { leftOutLine, summarize } from '../feedback/summary'
import { StatusGlyph } from '../status/StatusGlyph'
import { STOPPED_MESSAGE } from '../workspace/bridge'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import styles from './SendMenu.module.css'
import { Tip } from './Tip'

const WHEN = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** What the popover shows after the user pressed Send. */
export type Outcome =
  | { kind: 'sent'; count: number; prompt: string; copied: boolean; downloaded: boolean }
  | { kind: 'failed'; draft: FeedbackDraft; prompt: string }

/** The prompt box: read-only, so the user can still select it by hand when the copy fails, with a Copy button. */
function PromptBox({ prompt }: { prompt: string }) {
  const [copied, setCopied] = useState<boolean | undefined>()
  return (
    <div className={styles.promptBox}>
      <p className={styles.prompt} aria-label="Prompt">
        {prompt}
      </p>
      <Tip label={copied === false ? 'Could not copy' : copied ? 'Copied' : 'Copy prompt'}>
        <button
          type="button"
          className={clsx(buttons.button, buttons.quiet, buttons.small, buttons.icon, styles.copy)}
          aria-label="Copy prompt"
          onClick={() => void copyText(prompt).then(setCopied)}
        >
          <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </Tip>
    </div>
  )
}

export interface SendPanelProps {
  outcome: Outcome | undefined
  /** What a send would hold now. */
  draft: FeedbackDraft | undefined
  /** How many of its items are new. */
  count: number
  /** How many items that were sent before have no answer yet. */
  again: number
  lastSent: string | undefined
  /** Whether a send writes into the open folder. Otherwise it downloads a file. */
  inFolder: boolean
  stopped: boolean
  prompt: string
  busy: boolean
  sendRef: RefObject<HTMLButtonElement | null>
  sentRef: RefObject<HTMLParagraphElement | null>
  onSend: () => void
  onRetry: (download: boolean) => void
  /** Selects a mark that a send leaves out. */
  onShow: (id: string) => void
}

/** What the Send popover holds. It has a script of its own, which loads once the page is idle (`preloadWhenIdle`). */
export function SendPanel({
  outcome,
  draft,
  count,
  again,
  lastSent,
  inFolder,
  stopped,
  prompt,
  busy,
  sendRef,
  sentRef,
  onSend,
  onRetry,
  onShow,
}: SendPanelProps) {
  const rows = draft ? summarize(draft.feedback) : []
  const skipped = draft?.skipped ?? []
  const firstSkipped = skipped[0]?.id

  const skippedLine = skipped.length > 0 && (
    <div className={styles.skipped}>
      <p className={styles.sentLine}>
        <StatusGlyph state="skipped" withWord />
        {leftOutLine(skipped.map((s) => s.reason))}
      </p>
      {firstSkipped && (
        <button type="button" className={clsx(buttons.button, buttons.link, buttons.small)} onClick={() => onShow(firstSkipped)}>
          Show
        </button>
      )}
    </div>
  )

  let body
  if (outcome?.kind === 'sent') {
    body = (
      <>
        <p ref={sentRef} className={styles.sentHead} role="status" tabIndex={-1}>
          <StatusGlyph state="sent" size={14} withWord />
          {outcome.count === 1 ? 'Sent 1 item' : `Sent ${outcome.count} items`}
        </p>
        {outcome.downloaded ? <p className={styles.line}>Downloaded feedback.json.</p> : <p className={styles.path}>.anatomy/feedback.json</p>}
        <PromptBox prompt={outcome.prompt} />
        <p className={styles.line}>{outcome.copied ? 'Prompt copied. Paste it to your agent.' : 'Could not copy. Select the prompt and copy it.'}</p>
      </>
    )
  } else if (outcome?.kind === 'failed') {
    body = (
      <>
        <p className={styles.error} role="alert">
          {inFolder ? (stopped ? STOPPED_MESSAGE : 'Could not write .anatomy/feedback.json.') : 'Could not download feedback.json.'}
        </p>
        <div className={styles.actions}>
          <button type="button" className={clsx(buttons.button, buttons.small)} disabled={busy} onClick={() => onRetry(!inFolder)}>
            Try again
          </button>
          {inFolder && (
            <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small)} disabled={busy} onClick={() => onRetry(true)}>
              Download instead
            </button>
          )}
        </div>
      </>
    )
  } else if (count === 0) {
    body = (
      <>
        <p className={styles.nothing}>Nothing new to send.</p>
        {lastSent && <p className={styles.line}>Last sent {WHEN.format(new Date(lastSent))}.</p>}
        {lastSent && <PromptBox prompt={prompt} />}
        {again > 0 && (
          <div className={styles.foot}>
            <p className={styles.sentLine}>
              <StatusGlyph state="sent" />
              {again === 1 ? '1 item has no answer yet.' : `${again} items have no answer yet.`}
            </p>
            <button type="button" className={clsx(buttons.button, buttons.small)} disabled={busy} onClick={() => onSend()}>
              {inFolder ? 'Send again' : 'Download again'}
            </button>
          </div>
        )}
        {skippedLine}
      </>
    )
  } else {
    body = (
      <>
        <ul className={styles.rows} aria-label="What goes">
          {rows.map((r) => (
            <li key={r.label} className={styles.row}>
              <span>{r.label}</span>
              <span className={styles.count}>{r.count}</span>
            </li>
          ))}
        </ul>
        {again > 0 && (
          <p className={styles.sentLine}>
            <StatusGlyph state="sent" />
            {again === 1 ? 'Includes 1 item sent before that has no answer yet.' : `Includes ${again} items sent before that have no answer yet.`}
          </p>
        )}
        {skippedLine}
        <div className={styles.foot}>
          <p className={styles.line}>{inFolder ? 'Writes .anatomy/feedback.json and copies a prompt.' : 'Downloads feedback.json.'}</p>
          <button ref={sendRef} type="button" className={clsx(buttons.button, buttons.primary, buttons.large)} disabled={busy} onClick={() => onSend()}>
            {inFolder ? 'Send' : 'Download and copy'}
          </button>
        </div>
      </>
    )
  }

  return body
}
