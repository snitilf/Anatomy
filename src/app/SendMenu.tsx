import { Popover } from '@base-ui/react/popover'
import { clsx } from 'clsx'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { CameraSlotContext } from '../canvas/cameraContext'
import { useCommand } from '../commands/context'
import { ariaShortcut } from '../commands/keys'
import { buildFeedback, previewFeedback, serializeFeedback, unsentCount, type FeedbackDraft } from '../feedback/build'
import { waitingForAgent } from '../feedback/waiting'
import { StatusGlyph } from '../status/StatusGlyph'
import { newId } from '../layer/edits'
import { writeAgentFiles } from './agentFiles'
import { downloadedPrompt, SEND_PROMPT } from './agentPrompts'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import { downloadText } from './download'
import { sendPanelScript, useOnDemand } from './onDemand'
import styles from './SendMenu.module.css'
import type { Outcome } from './SendPanel'
import { useAppDispatch, useAppStore, useAppStoreApi } from './store'
import { Tip } from './Tip'
import { useUi, useUiApi } from './ui'
import { useWorkspace } from './workspaceContext'

/**
 * Send to agent: the top bar's primary action. The first press shows what will go, because a drawing that says nothing
 * can only be fixed before the send. Send copies the prompt first, while the press still allows it, then writes
 * `.anatomy/feedback.json` (or downloads feedback.json for a board opened as a file), then records the send.
 */
export function SendMenu({ className }: { className?: string | undefined }) {
  const view = useCommand('send')
  const open = useUi((u) => u.sendOpen)
  const uiApi = useUiApi()
  const store = useAppStoreApi()
  const dispatch = useAppDispatch()
  const camera = useContext(CameraSlotContext)
  // Only the user's items, so moving a card does not draw the top bar again. Positions are read when the draft is made.
  const items = useAppStore(
    useShallow((s) => ({
      board: s.board,
      notes: s.layer?.notes,
      marks: s.layer?.marks,
      archive: s.layer?.archive,
      answers: s.layer?.answers,
      sent: s.layer?.sent,
    })),
  )
  const board = items.board
  const { origin, folder, writeFolderFile, stopped } = useWorkspace()
  const [outcome, setOutcome] = useState<Outcome | undefined>()
  const [busy, setBusy] = useState(false)
  const suppressReturnFocus = useRef(false)
  const sendRef = useRef<HTMLButtonElement>(null)
  const sentRef = useRef<HTMLParagraphElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const inFolder = origin === 'folder' && folder?.state === 'open'
  const prompt = inFolder ? SEND_PROMPT : downloadedPrompt(board?.title ?? '')
  // What a send would hold now. The ID is a stand-in: the real one is made when the user sends.
  // Opening reads the map again, so the summary matches the lines on screen.
  const [openSeen, setOpenSeen] = useState(open)
  const [scene, setScene] = useState(() => camera.get()?.scene())
  if (openSeen !== open) {
    setOpenSeen(open)
    setScene(camera.get()?.scene())
  }
  const draft = useMemo(() => {
    const { board: b, layer: l } = store.getState()
    return b && l ? previewFeedback(b, l, scene ?? camera.get()?.scene()) : undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- the items are the trigger: the draft reads the store, and only these parts of it matter
  }, [items, scene, store, camera])
  const layer = store.getState().layer
  const count = draft ? unsentCount(draft) : 0

  useOnDemand(sendPanelScript, open, () => {
    toast.error('The Send to agent panel could not load.')
    uiApi.setSendOpen(false)
  })

  // After a send, focus moves to the result, so the Send button leaving does not drop focus to the page.
  useEffect(() => {
    if (outcome?.kind === 'sent') sentRef.current?.focus()
  }, [outcome])

  if (!board || !layer || !view.visible) return null

  function consumeReturnFocus() {
    const suppressed = suppressReturnFocus.current
    suppressReturnFocus.current = false
    return suppressed
  }

  function setOpen(next: boolean) {
    if (next) setOutcome(undefined)
    else suppressReturnFocus.current = true
    uiApi.setSendOpen(next)
  }

  async function deliver(ready: FeedbackDraft, text: string, copying: Promise<boolean>, download: boolean) {
    const json = serializeFeedback(ready.feedback)
    if (download) {
      try {
        downloadText('feedback.json', json)
      } catch {
        setOutcome({ kind: 'failed', draft: ready, prompt: text })
        return
      }
    } else {
      await writeAgentFiles(writeFolderFile)
      if (!(await writeFolderFile('feedback.json', json))) {
        setOutcome({ kind: 'failed', draft: ready, prompt: text })
        return
      }
    }
    dispatch({ type: 'feedbackSent', sent: ready.sent })
    setOutcome({
      kind: 'sent',
      count: ready.feedback.items.length + ready.feedback.withdrawn.length,
      prompt: text,
      copied: await copying,
      downloaded: download,
    })
  }

  function send(download = !inFolder) {
    const { board: b, layer: l } = store.getState()
    if (!b || !l || busy) return
    // The copy starts inside the press, where the browser still allows it.
    const copying = copyText(prompt)
    const ready = buildFeedback(b, l, { id: newId('feedback'), now: new Date(), scene: camera.get()?.scene() })
    setBusy(true)
    void deliver(ready, prompt, copying, download).finally(() => setBusy(false))
  }

  function retry(download: boolean) {
    if (outcome?.kind !== 'failed' || busy) return
    const copying = copyText(outcome.prompt)
    setBusy(true)
    void deliver(outcome.draft, outcome.prompt, copying, download).finally(() => setBusy(false))
  }

  const again = draft?.again.length ?? 0
  const lastSent = layer.sent?.at

  // Sent, and the agent has not written back: the button says so until it does, or until there is something new to send.
  const waiting = waitingForAgent({ sent: layer.sent, revision: board.revision, unanswered: again, unsent: count })
  const label = count > 0 ? `${view.label}, ${count} new` : waiting ? `${view.label}, waiting for the agent` : view.label
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tip label={view.label} keys={view.shortcut} holdWhile={open} consumeReturnFocus={consumeReturnFocus}>
        <Popover.Trigger
          render={
            <button
              type="button"
              className={clsx(buttons.button, styles.trigger, className)}
              aria-label={label}
              data-new={count > 0 ? '' : undefined}
              data-waiting={waiting ? '' : undefined}
              aria-keyshortcuts={ariaShortcut('Mod+Enter')}
            >
              {waiting && <StatusGlyph state="sent" />}
              {waiting ? 'Waiting for the agent' : view.label}
              {count > 0 && ' '}
              {count > 0 && <span className={styles.badge}>{count}</span>}
            </button>
          }
        />
      </Tip>
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="bottom" align="end" sideOffset={4} collisionPadding={8}>
          <Popover.Popup className={styles.panel} aria-label="Send to agent" initialFocus={() => sendRef.current ?? headingRef.current ?? true}>
            {outcome?.kind !== 'sent' && (
              <h2 ref={headingRef} className={styles.heading} tabIndex={-1}>
                Send to agent
              </h2>
            )}
            <sendPanelScript.Component
              outcome={outcome}
              draft={draft}
              count={count}
              again={again}
              lastSent={lastSent}
              inFolder={inFolder}
              stopped={stopped}
              prompt={prompt}
              busy={busy}
              sendRef={sendRef}
              sentRef={sentRef}
              onSend={() => send()}
              onRetry={retry}
              onShow={(id) => {
                setOpen(false)
                dispatch({ type: 'select', selection: { type: 'mark', id } })
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
