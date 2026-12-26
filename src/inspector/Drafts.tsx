import { clsx } from 'clsx'
import { createElement } from 'react'
import { toast } from '../app/toast'
import buttons from '../app/buttons.module.css'
import { useAppDispatch, useAppStore } from '../app/store'
import { useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { fingerprintTarget } from '../layer/fingerprint'
import { markName } from '../layer/markWords'
import { newId } from '../layer/edits'
import type { Layer } from '../layer/model'
import { dropDraft, writeDraft, type Draft, isNewDraft, useDrafts } from '../app/drafts'
import { selectionOfTarget } from '../notes/review'
import { hasPage, noteWhere, targetName } from '../notes/targets'
import { StatusGlyph } from '../status/StatusGlyph'
import { notesGroup } from './hooks'
import { MARK_ICONS } from './markIcons'
import notes from './notes.module.css'
import { usePanel } from './panelContext'
import { Picker } from './Picker'
import { useGoToStep } from './walkthroughStep'

const textAction = clsx(buttons.button, buttons.link, buttons.small, notes.textAction)

/** One unfinished note, as a message of the user: its words, what it is about, and a press that leads back to the field that holds them. */
export function DraftItem({ board, layer, draft }: { board: Board; layer: Layer; draft: Draft }) {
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
  const lost = !mark && target.type !== 'board' && (fingerprintTarget(board, target) === undefined || !hasPage(board, target))
  // Only a new one can have nowhere to go: a saved note whose target left has its field on this page (`draftsOf`).
  const gone = fresh && lost
  const where = mark ? markName(mark, board, was) : noteWhere(board, target)
  function open() {
    if (mark) dispatch({ type: 'select', selection: { type: 'mark', id: mark.id }, alone: true })
    else if (target.type === 'step') {
      goToStep(target, choose)
      // At mid width a walkthrough closes the drawer, and the words are in it.
      ui.setSidebarOpen(true)
    } else dispatch({ type: 'select', selection: selectionOfTarget(target), alone: true })
    ui.setTab('details')
    // After the panel shows the target: the field of a saved note scrolls into view, and a new one takes the focus.
    requestAnimationFrame(() => {
      if (note) {
        ui.showGroup(notesGroup(target))
        showNote?.(note.id)
      } else if (!mark) ui.askComposer({ key: draft.key })
    })
  }

  function remove() {
    dropDraft(scope, draft.key)
    toast('Draft deleted', { action: { label: 'Undo', onClick: () => writeDraft(scope, draft) } })
  }

  const asks = !mark && draft.kind === 'question'

  const content = (
    <>
      <span className={notes.text}>{draft.text}</span>
      {(!gone || asks) && (
        <span className={notes.meta}>
          {!gone && (
            <span className={notes.draftPlace}>
              {mark && createElement(MARK_ICONS[mark.kind], { className: notes.markIcon, size: 14 })}
              {where}
            </span>
          )}
          {!gone && asks && <span aria-hidden="true">·</span>}
          {asks && <span>Question</span>}
        </span>
      )}
    </>
  )

  return (
    <li className={notes.item} data-yours="">
      <div className={notes.note}>
        <span className={notes.who} data-from="you">
          You<span className="sr-only">{asks ? ', question:' : ':'} </span>
        </span>
        {gone ? (
          <p className={clsx(notes.body, notes.draft)}>{content}</p>
        ) : (
          <button type="button" className={clsx(notes.body, notes.draft)} onClick={open}>
            {content}
          </button>
        )}
      </div>
      {gone && (
        <div className={notes.state}>
          <p className={notes.stateLine} data-tone="danger">
            <StatusGlyph state="relinking" withWord />
            <span>{targetName(was, target)} was removed.</span>
          </p>
          <div className={notes.stateActions}>
            <Picker
              board={board}
              from={target}
              onPick={(next) => {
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
