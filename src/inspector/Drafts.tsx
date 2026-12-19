import { clsx } from 'clsx'
import { CircleHelp } from 'lucide-react'
import { createElement } from 'react'
import { toast } from 'sonner'
import buttons from '../app/buttons.module.css'
import rowsCss from '../app/rows.module.css'
import { useAppDispatch, useAppStore } from '../app/store'
import { useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { fingerprintTarget } from '../layer/fingerprint'
import { MARK_WORDS } from '../layer/markWords'
import { newId } from '../layer/edits'
import type { Layer } from '../layer/model'
import { dropDraft, writeDraft, type Draft, isNewDraft, useDrafts } from '../app/drafts'
import { selectionOfTarget } from '../notes/review'
import { noteWhere, targetName } from '../notes/targets'
import { StatusGlyph } from '../status/StatusGlyph'
import { pickedTarget, targetItems } from './answers'
import { Group } from './bits'
import { MARK_ICONS, NOTE_ICON } from './markIcons'
import notes from './notes.module.css'
import { usePanel } from './panelContext'
import { Picker } from './Picker'
import styles from './view.module.css'
import { useGoToStep } from './walkthroughStep'

const textAction = clsx(buttons.button, buttons.link, buttons.small, notes.textAction)

/** One unfinished note: its words, what it is about, and a press that leads back to the field that holds them. */
function DraftItem({ board, layer, draft }: { board: Board; layer: Layer; draft: Draft }) {
  const dispatch = useAppDispatch()
  const ui = useUiApi()
  const { choose, noteAdded: showNote } = usePanel()
  const goToStep = useGoToStep()
  const was = useAppStore((s) => s.previousBoard) ?? board
  const { scope } = useDrafts()
  const fresh = isNewDraft(draft, layer)
  const note = fresh ? undefined : layer.notes.find((n) => n.id === draft.edit?.id)
  const mark = fresh ? undefined : layer.marks.find((m) => m.id === draft.edit?.id)
  const target = note?.target ?? draft.target
  const lost = !mark && target.type !== 'board' && fingerprintTarget(board, target) === undefined
  // Only a new one can have nowhere to go: a saved note is on this page, under Needs relinking.
  const gone = fresh && lost
  const where = mark ? MARK_WORDS[mark.kind] : noteWhere(board, target)
  const icon = mark ? MARK_ICONS[mark.kind] : draft.kind === 'note' ? NOTE_ICON : CircleHelp

  function open() {
    // A saved note whose target left has its field here, in Review.
    if (note && lost) {
      ui.setGroup('relinking', true)
      showNote?.(note.id)
      return
    }
    if (mark) dispatch({ type: 'select', selection: { type: 'mark', id: mark.id } })
    else if (target.type === 'step') {
      goToStep(target, choose)
      // At mid width a walkthrough closes the drawer, and the words are in it.
      ui.setSidebarOpen(true)
    } else dispatch({ type: 'select', selection: selectionOfTarget(target) })
    ui.setTab('details')
    // After the panel shows the target: the field of a saved note scrolls into view, and a new one takes the focus.
    requestAnimationFrame(() => {
      if (note) {
        ui.setGroup(target.type === 'step' ? 'step-notes' : 'notes', true)
        showNote?.(note.id)
      } else if (!mark) ui.askComposer({ key: draft.key })
    })
  }

  function remove() {
    dropDraft(scope, draft.key)
    toast('Draft deleted', { action: { label: 'Undo', onClick: () => writeDraft(scope, draft) } })
  }

  const content = (
    <>
      {createElement(icon, { className: clsx(rowsCss.icon, notes.yoursGlyph), size: 14, strokeWidth: 1.5, 'aria-hidden': true })}
      <span className={styles.rowMain}>
        <span className={clsx(styles.rowTitle, styles.wraps)}>{draft.text}</span>
        <span className={clsx(styles.rowMeta, styles.wraps)}>{gone ? 'Draft' : `Draft · ${where}`}</span>
      </span>
    </>
  )

  return (
    <li className={notes.feedItem}>
      {gone ? (
        <p className={clsx(rowsCss.row, rowsCss.sm, styles.multiRow, styles.staticRow)}>{content}</p>
      ) : (
        <button type="button" className={clsx(rowsCss.row, rowsCss.sm, styles.multiRow)} onClick={open}>
          {content}
        </button>
      )}
      {gone && (
        <div className={notes.state}>
          <p className={notes.stateLine} data-tone="danger">
            <StatusGlyph state="relinking" withWord />
            <span>{targetName(was, target)} was removed.</span>
          </p>
          <div className={notes.stateActions}>
            <Picker
              label="Attach to"
              trigger="Attach to"
              placeholder="Search parts and connections"
              items={targetItems(board, { steps: target.type === 'step' })}
              onPick={(value) => {
                const next = pickedTarget(board, value)
                if (!next) return
                // A new key, so the field of a note that comes back cannot replace these words.
                dropDraft(scope, draft.key)
                writeDraft(scope, { key: newId('note'), at: draft.at, kind: draft.kind, target: next, text: draft.text })
              }}
            />
          </div>
        </div>
      )}
      <div className={notes.feedActions}>
        <button type="button" className={textAction} data-tone="danger" onClick={remove}>
          Delete
        </button>
      </div>
    </li>
  )
}

/** The notes the user started and has not saved. They are not sent. */
export function Drafts({ board, layer }: { board: Board; layer: Layer }) {
  const { drafts } = useDrafts()
  if (drafts.length === 0) return null
  return (
    <Group name="drafts" title="Drafts" count={drafts.length}>
      <ul className={notes.feed}>
        {drafts.map((draft) => (
          <DraftItem key={draft.key} board={board} layer={layer} draft={draft} />
        ))}
      </ul>
    </Group>
  )
}
