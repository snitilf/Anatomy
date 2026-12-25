import { clsx } from 'clsx'
import { NotePencil, Trash } from '../icons/icons'
import { useEffect, useRef, useState, type HTMLAttributes, type MouseEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { Excerpt } from '../app/Fold'
import { leaveField } from '../app/drawerFocus'
import { Kbd } from '../app/Kbd'
import { useKeepTheirs, useWhenLost } from '../app/otherWindow'
import { Segmented, type SegmentedOption } from '../app/Segmented'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { Tip } from '../app/Tip'
import { useUi, useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { prefersStillness } from '../canvas/cameraContext'
import { changedFields } from '../layer/diff'
import { newId } from '../layer/edits'
import { markTitle } from '../layer/markWords'
import { LAYER_LIMITS, type UserItem, type Note, type NoteStatus, type Response, type Target } from '../layer/model'
import { pendingAnswers, plural } from '../layer/round'
import { noteStatus, wasSent } from '../layer/status'
import { isDraft, isNewDraft, useDrafts, useEditing, useFieldDraft } from '../app/drafts'
import { noteWhere, sameTarget, targetName } from '../notes/targets'
import { deletedMessage } from '../notes/deletedName'
import { deletedToast } from '../notes/undoToast'
import { selectionOfTarget } from '../notes/review'
import { StatusGlyph, StatusWord } from '../status/StatusGlyph'
import { Markdown, plainText } from '../text/markdown'
import { noteState, stateTextColor, STATE_WORD } from '../status/state'
import { answerFor } from './answers'
import { formatKeys } from '../commands/keys'
import { Group, Joined, PartLink } from './bits'
import { notesGroup, useHandFocusOn } from './hooks'
import { partName, shortDate } from './names'
import styles from './notes.module.css'
import view from './view.module.css'
import { usePanel } from './panelContext'
import { spotOf, spotProps } from './spotlight'
import { Picker } from './Picker'
import { useGoToStep } from './walkthroughStep'

/**
 * The agent's answer to one of the user's items. The agent wrote it, so it is neutral: never the color of the user's own work.
 * `onDismiss` puts the item and its answer in the archive.
 */
export function AgentAnswer({ board, answer, onDismiss }: { board: Board; answer: Response; onDismiss?: (() => void) | undefined }) {
  return (
    <div className={styles.answer}>
      {/* Plain words say who wrote it, so it never rests on color: the agent's answer is the grey word. */}
      <span className={styles.who} data-from="agent">
        Agent<span className="sr-only">{`, ${STATE_WORD[answer.status].toLowerCase()}:`} </span>
      </span>
      <div className={styles.messageBody}>
        {answer.text !== '' && <Markdown source={answer.text} className={clsx(view.prose, styles.answerText)} />}
        <div>
          <p className={styles.meta} aria-hidden="true">
            <StatusWord state={answer.status} />
          </p>
          {answer.status === 'adopted' && answer.changed.length > 0 && (
            <p className={clsx(styles.meta, styles.changed)}>
              Changed:{' '}
              <Joined
                items={answer.changed}
                render={(id) => <PartLink id={id} name={partName(board, id) ?? board.relationships.find((r) => r.id === id)?.label} />}
              />
            </p>
          )}
        </div>
        {onDismiss && (
          <div className={styles.answerActions}>
            <button type="button" className={clsx(buttons.button, buttons.link, buttons.small, styles.textAction)} onClick={onDismiss}>
              Dismiss
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** What the user wrote, as the first message of a thread: cut to two lines, or `whole` for the question that an answer on the page of the notes waits on. */
export function YouLine({ entry, id, whole = false, ...rest }: { entry: UserItem; id?: string | undefined; whole?: boolean } & HTMLAttributes<HTMLDivElement>) {
  const question = entry.type === 'note' && entry.item.kind === 'question'
  return (
    <div className={styles.note} {...rest}>
      <span className={styles.who} data-from="you">
        You<span className="sr-only">{question ? ', question:' : ':'} </span>
      </span>
      <Excerpt className={styles.body} lines={whole ? undefined : 2}>
        <p id={id} className={styles.text}>
          {entry.type === 'note' ? entry.item.text : markTitle(entry.item)}
        </p>
      </Excerpt>
    </div>
  )
}

/** The answer to an item still on the map, with Dismiss. Nothing when the agent has not answered it. */
export function ItemAnswer({ board, id }: { board: Board; id: string }) {
  const dispatch = useAppDispatch()
  const answer = useAppStore((s) => answerFor(s.layer, id))
  if (!answer) return null
  return (
    <AgentAnswer board={board} answer={answer} onDismiss={() => dispatch({ type: 'itemsArchived', answers: [{ id, response: answer }], now: new Date() })} />
  )
}

/**
 * Where the note stands against the open revision: a neutral history line, or a danger line when its target left.
 * Edit is gone while the note's field is open (`editing`), as the note's own tools are.
 * `onSettled` runs after Still true or Attach to, which take the line away. `onRemove` runs just before Delete, while the
 * note is still there, and what it returns runs after it, so a caller can hand the focus on.
 */
export function StatusLine({
  note,
  status,
  board,
  onEdit,
  editing = false,
  onSettled,
  onRemove,
}: {
  note: Note
  status: Exclude<NoteStatus, 'current'>
  board: Board
  onEdit: () => void
  editing?: boolean | undefined
  onSettled?: (() => void) | undefined
  onRemove?: (() => () => void) | undefined
}) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const previous = useAppStore((s) => s.previousBoard)
  const was = previous ?? board
  if (status === 'possibly-outdated') {
    const fields = changedFields(was, board, note.target)
    return (
      <div className={styles.state}>
        <p className={styles.stateLine}>
          <StatusGlyph state="outdated" withWord />
          <span>
            {targetName(board, note.target)} changed{fields.length > 0 ? `: ${fields.join(', ')}` : ''}.
            {note.target.type === 'step' && fields.includes('caption') && ` It said: “${plainText(note.target.caption)}”`}
          </span>
        </p>
        <div className={styles.stateActions}>
          <button
            type="button"
            className={clsx(buttons.button, buttons.small)}
            onClick={() => {
              dispatch({ type: 'noteConfirmed', id: note.id, now: new Date() })
              onSettled?.()
            }}
          >
            Still true
          </button>
          {!editing && (
            <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small)} onClick={onEdit}>
              Edit
            </button>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className={styles.state}>
      <p className={styles.stateLine} data-tone="danger">
        <StatusGlyph state="relinking" withWord />
        <span>{targetName(was, note.target)} was removed.</span>
      </p>
      <div className={styles.stateActions}>
        <Picker
          board={board}
          from={note.target}
          onPick={(target) => {
            if (target) dispatch({ type: 'noteRelinked', id: note.id, target, now: new Date() })
            onSettled?.()
          }}
        />
        <button
          type="button"
          className={clsx(buttons.button, buttons.quiet, buttons.small)}
          onClick={() => {
            const after = onRemove?.()
            dispatch({ type: 'noteDeleted', id: note.id })
            deletedToast(deletedMessage({ type: note.kind }), dispatch, store)
            after?.()
          }}
        >
          Delete
        </button>
      </div>
    </div>
  )
}

/** A note's words, held to six lines with a button that shows the rest. */
export function NoteText({ text }: { text: string }) {
  return (
    <Excerpt lines={6}>
      <p className={styles.text}>{text}</p>
    </Excerpt>
  )
}

/** A field the user asked for takes the words to go on with, not words to go in front. */
const caretToEnd = (field: HTMLTextAreaElement | null) => field?.setSelectionRange(field.value.length, field.value.length)

/**
 * The note's words in a field, with Save and Cancel. Cmd or Ctrl with Enter saves. Escape closes a field with unchanged
 * words, and leaves one with changed words as it is. Words that are not saved are kept as a draft, which brings the field back. `focus` is for a field that the user asked for.
 */
export function NoteEditor({ note, onClose, focus }: { note: Note; onClose: () => void; focus: boolean }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const field = useFieldDraft((d) => d.edit?.item === 'note' && d.edit.id === note.id)
  const [start] = useState(() => field.draft?.edit?.start ?? note.text)
  // Whether the note was changed by someone else while the draft waited.
  const [stale] = useState(() => field.draft !== undefined && note.text !== start)
  const draft = field.draft?.text ?? start
  const kind = note.kind === 'note' ? 'note' : 'question'
  const text = draft.trim()
  const keepTheirs = useKeepTheirs()
  useWhenLost(note.id, () => {
    if (!isDraft(draft, start)) return
    dispatch({ type: 'noteAdded', id: note.id, kind: note.kind, target: note.target, text, now: new Date() })
    // A note that was refused, its part gone or the list full, leaves the words as a draft.
    if (store.getState().layer?.notes.some((n) => n.id === note.id)) field.drop(draft)
  })

  function change(value: string) {
    field.write(draft, { kind: note.kind, target: note.target, text: value, edit: { item: 'note', id: note.id, start } })
  }

  function close() {
    field.drop(draft)
    onClose()
  }

  function save() {
    if (text.length === 0) return
    if (isDraft(draft, start) && text !== note.text) {
      if (stale) dispatch({ type: 'presentKept' })
      else keepTheirs(start, note.text)
      dispatch({ type: 'noteEdited', id: note.id, text, now: new Date() })
    }
    close()
  }

  return (
    <div className={styles.editor} data-draft-field="">
      <textarea
        className={styles.textarea}
        name="note-edit"
        aria-label={`Edit ${kind}`}
        value={draft}
        maxLength={LAYER_LIMITS.noteText}
        rows={3}
        autoFocus={focus}
        ref={focus ? caretToEnd : undefined}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            save()
          } else if (event.key === 'Escape') {
            event.stopPropagation()
            if (isDraft(draft, start)) leaveField(event.currentTarget)
            else close()
          }
        }}
      />
      <div className={styles.editorActions}>
        <button type="button" className={clsx(buttons.button, buttons.small)} disabled={text.length === 0} onClick={save}>
          Save
        </button>
        <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small)} onClick={close}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/**
 * One note or question: a block in the user's color, with its state and the agent's answer under it. `listed` is for the page
 * of the notes, which has the notes of the whole board under what state they are in: the block says what it is about instead,
 * and a press on its words shows that.
 */
export function NoteBlock({ note, board, listed = false }: { note: Note; board: Board; listed?: boolean }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const state = useAppStore((s) => (s.layer ? noteState(board, s.layer, note) : 'unsent'))
  const { choose, scrollRef, recentNoteId } = usePanel()
  const itemRef = useRef<HTMLLIElement>(null)
  const handOn = useHandFocusOn(itemRef)
  const { editing, asked, setEditing } = useEditing(note.id)
  const goToStep = useGoToStep()
  const status = noteStatus(board, note)
  const kind = note.kind === 'note' ? 'Note' : 'Question'
  const isRecent = recentNoteId === note.id
  const flashing = isRecent && !prefersStillness()
  const show = () => (note.target.type === 'step' ? goToStep(note.target, choose) : choose(selectionOfTarget(note.target)))
  // A press on the words shows the thing as a press on its name does, unless it is on a control or ends a selection.
  const press = {
    onClick: (e: MouseEvent) => !(e.target as Element).closest('button, textarea') && window.getSelection()?.isCollapsed !== false && show(),
    ...spotProps(spotOf(selectionOfTarget(note.target))),
  }

  // After Add, scroll the new note fully above the composer; instant when reduced motion is on.
  useEffect(() => {
    if (!isRecent) return
    const still = prefersStillness()
    let live = true
    const scrollToNote = () => {
      const scroller = scrollRef?.current
      const item = itemRef.current
      if (!scroller || !item) return
      const sRect = scroller.getBoundingClientRect()
      const composerForm = scroller.nextElementSibling?.querySelector('form')
      const visibleBottom = Math.min(sRect.bottom, composerForm ? composerForm.getBoundingClientRect().top : sRect.bottom)
      const iRect = item.getBoundingClientRect()
      const margin = 8
      if (iRect.bottom > visibleBottom - margin) {
        scroller.scrollTo?.({
          top: scroller.scrollTop + (iRect.bottom - (visibleBottom - margin)),
          behavior: still ? 'instant' : 'smooth',
        })
      } else if (iRect.top < sRect.top + margin) {
        scroller.scrollTo?.({
          top: Math.max(0, scroller.scrollTop - (sRect.top + margin - iRect.top)),
          behavior: still ? 'instant' : 'smooth',
        })
      }
    }
    const raf = requestAnimationFrame(() => {
      const scroller = scrollRef?.current
      if (!scroller) return
      // A fold above the note that is still moving would carry the note past where it was aimed: wait for it.
      const moving = (scroller.getAnimations?.({ subtree: true }) ?? []).filter((a) => {
        const el = a.effect instanceof KeyframeEffect ? a.effect.target : null
        return el instanceof HTMLElement && (el.hasAttribute('data-state') || el.parentElement?.hasAttribute('data-state'))
      })
      if (moving.length === 0) scrollToNote()
      else void Promise.allSettled(moving.map((a) => a.finished)).then(() => live && scrollToNote())
    })
    return () => {
      live = false
      cancelAnimationFrame(raf)
    }
  }, [isRecent, scrollRef])

  return (
    <li ref={itemRef} className={styles.item} data-status={status} data-yours="" data-flash={flashing ? '' : undefined}>
      <div className={styles.note} {...(listed && status !== 'needs-relinking' ? press : {})}>
        <span className={styles.who} data-from="you">
          You<span className="sr-only">{note.kind === 'note' ? ':' : ', question:'} </span>
        </span>
        <div className={styles.body}>
          {editing ? (
            <NoteEditor
              note={note}
              focus={asked}
              onClose={() => {
                const after = handOn()
                setEditing(false)
                // The field is gone, so focus goes to the button that opens it again, or to the next row if a save took the note out of its list.
                after('button[aria-label^="Edit"]')
              }}
            />
          ) : (
            <NoteText text={note.text} />
          )}
          <div className={styles.foot}>
            <div className={styles.meta}>
              {/* A note on a step says where it is everywhere, on a line of its own, and leads back to it. One whose step is gone says so below. */}
              {note.target.type === 'step'
                ? status !== 'needs-relinking' && (
                    <button type="button" className={clsx(styles.on, styles.onStep)} onClick={show}>
                      {noteWhere(board, note.target)}
                    </button>
                  )
                : listed &&
                  status !== 'needs-relinking' && (
                    <>
                      {note.target.type === 'board' ? (
                        <span>{targetName(board, note.target)}</span>
                      ) : (
                        <button type="button" className={styles.on} onClick={show}>
                          {targetName(board, note.target)}
                        </button>
                      )}
                      <span aria-hidden="true">·</span>
                    </>
                  )}
              {note.kind === 'question' && (
                <>
                  <span>Question</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{shortDate(note.updatedAt)}</span>
              {!listed && (state === 'unsent' || state === 'sent') && (
                <>
                  <span aria-hidden="true">·</span>
                  <StatusWord state={state} />
                </>
              )}
            </div>
            {!editing && (
              <div className={styles.tools}>
                <Tip label="Edit">
                  <button
                    type="button"
                    className={clsx(buttons.button, buttons.quiet, buttons.small, buttons.icon)}
                    aria-label={`Edit ${kind.toLowerCase()}`}
                    onClick={() => setEditing(true)}
                  >
                    <NotePencil size={14} />
                  </button>
                </Tip>
                <Tip label="Delete">
                  <button
                    type="button"
                    className={clsx(buttons.button, buttons.quiet, buttons.small, buttons.icon)}
                    aria-label={`Delete ${kind.toLowerCase()}`}
                    onClick={() => {
                      const after = handOn()
                      dispatch({ type: 'noteDeleted', id: note.id })
                      deletedToast(deletedMessage({ type: note.kind }), dispatch, store)
                      after()
                    }}
                  >
                    <Trash size={14} />
                  </button>
                </Tip>
              </div>
            )}
          </div>
        </div>
      </div>
      {status !== 'current' && (
        <StatusLine
          note={note}
          status={status}
          board={board}
          onEdit={() => setEditing(true)}
          editing={editing}
          onSettled={() => handOn()()}
          onRemove={handOn}
        />
      )}
      <ItemAnswer board={board} id={note.id} />
    </li>
  )
}

const KINDS: readonly SegmentedOption<Note['kind']>[] = [
  { value: 'note', label: 'Note' },
  { value: 'question', label: 'Question' },
]

/**
 * The pinned field to write a note or a question about what the panel shows. One row at rest. When it has focus or words,
 * it grows, with the kind and the Add button under it. C focuses it from anywhere. Cmd or Ctrl with Enter adds. Words not
 * added are a draft of their target, so they are here when the user comes back to it.
 */
export function Composer({ target, onFocusChange }: { target: Target; onFocusChange?: (focused: boolean) => void }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const { noteAdded } = usePanel()
  const form = useRef<HTMLFormElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const { board, layer } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer })))
  const held = useFieldDraft((d) => board !== undefined && layer !== undefined && isNewDraft(d, layer) && sameTarget(board, d.target, target))
  // The kind chosen before any words.
  const [chosen, setChosen] = useState<Note['kind']>('note')
  const kind = held.draft?.kind ?? chosen
  const text = held.draft?.text ?? ''
  const [focused, setFocused] = useState(false)

  function change(next: { kind: Note['kind']; text: string }) {
    setChosen(next.kind)
    held.write(text, { ...next, target })
  }

  const asked = useUi((u) => u.composer)
  const reply = useUi((u) => u.composerDraft)
  // A reply arrives with the kind of the item it follows up on. Words the user already has in the field stay as they are.
  const [applied, setApplied] = useState(asked)
  if (applied !== asked) {
    setApplied(asked)
    if (reply?.key) held.take(reply.key)
    else if (reply?.kind && !text.trim()) {
      setChosen(reply.kind)
      held.clear()
    }
  }
  const focusedAsked = useRef(asked)
  useEffect(() => {
    if (asked === focusedAsked.current) return
    focusedAsked.current = asked
    field.current?.focus()
  }, [asked])
  // A field that goes from the page is not written in any more, and no blur says so.
  const leave = useRef(onFocusChange)
  useEffect(() => {
    leave.current = onFocusChange
  })
  useEffect(() => () => leave.current?.(false), [])
  const empty = text.trim().length === 0
  const active = focused || !empty
  const on = target.type === 'step' ? ` on step ${target.step + 1}` : ''
  const label = `Add a ${kind}${on}`

  /** From the keyboard the field stays in use, for the next note. After a press on Add it closes. */
  function submit(keyboard: boolean) {
    if (empty) return
    const id = newId('note')
    dispatch({ type: 'noteAdded', kind, text: text.trim(), target, id, now: new Date() })
    // A note that was refused, over the limit, leaves the words in the field.
    if (!store.getState().layer?.notes.some((n) => n.id === id)) return
    // The new note shows in its group, even if the user had closed it.
    ui.showGroup(notesGroup(target))
    noteAdded?.(id)
    setChosen(kind)
    held.drop(text)
    if (keyboard) {
      field.current?.focus()
    } else {
      field.current?.blur()
      setFocused(false)
    }
  }

  return (
    <div className={styles.composerSlot}>
      <form
        data-draft-field=""
        ref={form}
        className={styles.composer}
        data-active={active || undefined}
        onSubmit={(event) => {
          event.preventDefault()
        }}
        onFocus={() => {
          setFocused(true)
          onFocusChange?.(true)
        }}
        onBlur={(event) => {
          if (form.current?.contains(event.relatedTarget)) return
          setFocused(false)
          onFocusChange?.(false)
        }}
      >
        <div className={styles.composeBox}>
          <textarea
            ref={field}
            className={styles.compose}
            name="note-text"
            aria-label={label}
            placeholder={label}
            value={text}
            maxLength={LAYER_LIMITS.noteText}
            rows={active ? 3 : 1}
            data-composer=""
            onChange={(event) => change({ kind, text: event.target.value })}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                // An empty field has nothing to add, so the key does what it does everywhere else.
                if (!empty) submit(true)
                else if (!event.repeat) ui.askSend()
              } else if (event.key === 'Escape') leaveField(event.currentTarget)
            }}
          />
          {!active && (
            <Kbd className={styles.hint} hidden>
              C
            </Kbd>
          )}
        </div>
        {active && (
          <div className={styles.composerFoot}>
            {/* A click on a choice, even the one that is on, hands the focus back to the field, so Cmd or Ctrl with Enter adds. A key press keeps it. */}
            <div className={styles.kind} onClick={(event) => event.detail > 0 && field.current?.focus()}>
              <Segmented label="Kind" value={kind} options={KINDS} onChange={(value) => change({ kind: value, text })} />
            </div>
            {text.length >= LAYER_LIMITS.noteText - 200 && (
              <span className={styles.counter} role="status">
                {text.length} of {LAYER_LIMITS.noteText}
              </span>
            )}
            <button
              type="submit"
              className={clsx(buttons.button, buttons.primary, buttons.small, styles.add)}
              disabled={empty}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              // A click with no pointer, from Enter or Space on the button, keeps the field in use.
              onClick={(event) => {
                event.preventDefault()
                submit(event.detail === 0)
              }}
            >
              Add
              <Kbd className={styles.addHint} hidden>
                {formatKeys('Mod+Enter')}
              </Kbd>
            </button>
          </div>
        )}
      </form>
    </div>
  )
}

/** What a closed list of notes has that is new: the answers that wait for the user, and the notes that wait to be sent. */
function NewInNotes({ notes }: { notes: readonly Note[] }) {
  const { answers, unsent } = useAppStore(
    useShallow(({ layer }) => {
      if (!layer) return { answers: 0, unsent: 0 }
      const pending = new Set(pendingAnswers(layer).map((e) => e.item.id))
      const answered = new Set(layer.answers.map((a) => a.id))
      return {
        answers: notes.filter((n) => pending.has(n.id)).length,
        unsent: notes.filter((n) => !answered.has(n.id) && !wasSent(layer, n)).length,
      }
    }),
  )
  return (
    <>
      {answers > 0 && <span style={stateTextColor('answered')}>{` · ${plural(answers, 'answer', 'answers')}`}</span>}
      {unsent > 0 && <span style={stateTextColor('unsent')}>{` · ${unsent} not sent`}</span>}
    </>
  )
}

/** The notes on one target. The composer is pinned under the panel. A walkthrough step has its own group. */
export function NotesSection({ target }: { target: Target }) {
  const ui = useUiApi()
  const { board, notes, archive } = useAppStore(useShallow((s) => ({ board: s.board, notes: s.layer?.notes, archive: s.layer?.archive })))
  // Beside the Overview the notes are all that the panel has.
  const overview = useUi((u) => u.view === 'overview')
  const { drafts } = useDrafts()
  const mine = board && notes ? notes.filter((n) => sameTarget(board, n.target, target)) : []
  const name = notesGroup(target)
  // Words of the user that wait in the field of a note are never behind a closed row that does not say so.
  const unfinished = drafts.some((d) => d.edit?.item === 'note' && mine.some((n) => n.id === d.edit?.id))
  useEffect(() => {
    if (unfinished) ui.showGroup(name)
  }, [unfinished, ui, name])
  if (!board || !archive) return null
  // An adopted note left the map for the archive and stays with its part, read only. A dismissed one is gone from it.
  const answered = archive.flatMap((e) =>
    e.type === 'note' && e.response.status === 'adopted' && sameTarget(board, e.item.target, target) ? [{ note: e.item, response: e.response }] : [],
  )
  // The note field at the bottom of the panel is the way to add one, so an empty list takes no room.
  if (mine.length + answered.length === 0) return null
  return (
    <Group
      name={name}
      defaultOpen={target.type !== 'board' || overview}
      closedSays={<NewInNotes notes={mine} />}
      title={target.type === 'step' ? `Notes on step ${target.step + 1}` : 'Notes'}
      count={mine.length + answered.length}
    >
      <ul className={styles.list}>
        {mine.map((note) => (
          <NoteBlock key={note.id} note={note} board={board} />
        ))}
        {answered.map(({ note, response }) => (
          <li key={note.id} className={styles.item} data-yours="" data-answered="">
            <YouLine entry={{ type: 'note', item: note }} />
            <AgentAnswer board={board} answer={response} />
          </li>
        ))}
      </ul>
    </Group>
  )
}
