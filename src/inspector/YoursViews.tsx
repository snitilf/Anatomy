import { clsx } from 'clsx'
import { Trash } from '../icons/icons'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { leaveField } from '../app/drawerFocus'
import { Kbd } from '../app/Kbd'
import { useKeepTheirs, useWhenLost } from '../app/otherWindow'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { CameraSlotContext } from '../canvas/cameraContext'
import { arrowEnds, describeMarkFor } from '../feedback/build'
import type { EndRef, MissingRef, Ref, SkipReason } from '../feedback/types'
import { LAYER_LIMITS, type ArrowEnd, type UserItem, type Mark } from '../layer/model'
import { StatusWord } from '../status/StatusGlyph'
import { itemState } from '../status/state'
import { SKIP_WORDS } from './skipWords'
import { useFieldDraft } from '../app/drafts'
import { formatKeys } from '../commands/keys'
import { endName, MARK_WORDS } from '../layer/markWords'
import { MARK_ICONS } from './markIcons'
import { deletedMessage } from '../notes/deletedName'
import { deletedToast } from '../notes/undoToast'
import { Group, Heading, Joined, PartLink, Prop, Props } from './bits'
import { answerFor } from './answers'
import { ItemAnswer } from './notes'
import notesStyles from './notes.module.css'
import { usePanel } from './panelContext'
import styles from './view.module.css'

/**
 * The note of a drawing, with what can be done with the drawing under it. The note saves when the field loses focus, which
 * Escape does, so nothing waits for Save: Save, or Command or Control and Enter, saves it and is done with the drawing.
 */
function NoteField({
  id,
  value,
  onSave,
  onLost,
  onDone,
  onDelete,
}: {
  /** The drawing that the note is on. */
  id: string
  value: string
  onSave: (value: string) => void
  /** Puts the drawing back with the note, when another window deleted it while the user was typing. */
  onLost: (value: string) => void
  /** Closes the drawing's view, as the Close cross does. */
  onDone: () => void
  onDelete: () => void
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  // The note command (C) moves focus here, as it does to the composer of a part.
  const asked = useUi((u) => u.composer)
  const lastAsked = useRef(asked)
  useEffect(() => {
    if (asked === lastAsked.current) return
    lastAsked.current = asked
    field.current?.focus()
  }, [asked])
  // Words that are not saved yet are kept as a draft, so they are here after the panel or the page goes and comes back.
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const kept = useFieldDraft((d) => d.edit?.item === 'mark' && d.edit.id === id)
  const stored = kept.draft
  const [draft, setDraft] = useState(() => stored?.text ?? value)
  /** What the draft was made from. */
  const [shown, setShown] = useState(() => stored?.edit?.start ?? value)
  // Whether the note was changed by someone else while the draft waited.
  const [stale] = useState(() => stored !== undefined && value !== shown)
  const text = draft.trim()
  // A change from elsewhere, such as undo, replaces the draft, unless the user is typing.
  if (shown !== value && (draft === shown || text === value)) {
    setShown(value)
    setDraft(value)
  }
  const keepTheirs = useKeepTheirs()
  useWhenLost(id, () => {
    if (text === shown.trim()) return
    onLost(text)
    // A drawing that was refused, over the limit, leaves the words as a draft.
    if (store.getState().layer?.marks.some((m) => m.id === id)) kept.drop(draft)
  })
  const change = (next: string) => {
    setDraft(next)
    kept.write(draft, { kind: 'note', target: { type: 'board' }, text: next, edit: { item: 'mark', id, start: shown } })
  }
  const save = () => {
    kept.drop(draft)
    if (text === value) return
    if (text === shown.trim()) {
      setShown(value)
      setDraft(value)
      return
    }
    if (stale) dispatch({ type: 'presentKept' })
    else keepTheirs(shown, value)
    onSave(text)
  }
  const uiApi = useUiApi()
  const done = () => {
    save()
    // With its note saved the drawing is finished, so the tool that drew it gives way to the Hand.
    const { tool } = uiApi.store.getState()
    if (text && (tool === 'pen' || tool === 'arrow')) uiApi.setTool('hand')
    onDone()
  }
  return (
    <div>
      <Group name="note" title="Note">
        <label className={styles.field}>
          <span className="sr-only">Note</span>
          <textarea
            ref={field}
            className={styles.textarea}
            rows={3}
            aria-label="Note"
            name="note"
            placeholder="Add a note"
            value={draft}
            maxLength={LAYER_LIMITS.noteText}
            data-draft-field={text === value ? '' : 'words'}
            onBlur={save}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                done()
              } else if (e.key === 'Escape') leaveField(e.currentTarget)
            }}
          />
        </label>
      </Group>
      {/* Outside the group, so a closed Note section keeps both. */}
      <div className={styles.markActions}>
        <button type="button" className={clsx(buttons.button, buttons.primary, buttons.small)} aria-keyshortcuts="Control+Enter Meta+Enter" onClick={done}>
          Save
          <Kbd className={notesStyles.addHint} hidden>
            {formatKeys('Mod+Enter')}
          </Kbd>
        </button>
        <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small, styles.danger)} onClick={onDelete}>
          <Trash size={14} />
          Delete
        </button>
      </div>
    </div>
  )
}

/** The agent's answer to the item, when it has one. */
function Answer({ board, id }: { board: Board; id: string }) {
  const answer = useAppStore((s) => answerFor(s.layer, id))
  if (!answer) return null
  return (
    <Group name="answer" title="Answer">
      <div className={styles.flush}>
        <ItemAnswer board={board} id={id} />
      </div>
    </Group>
  )
}

/** Whether the item went to the agent. `leftOut` is why a send would skip it, and says what to do until it is sent. */
function Status({ board, entry, leftOut }: { board: Board; entry: UserItem; leftOut: SkipReason | undefined }) {
  const state = useAppStore((s) => (s.layer ? itemState(board, s.layer, entry, leftOut ? new Set([entry.item.id]) : undefined) : 'unsent'))
  return (
    <Prop label="Status">
      <StatusWord state={state} {...(state === 'skipped' && leftOut ? { word: SKIP_WORDS[leftOut] } : {})} />
    </Prop>
  )
}

/** What an end of an arrow is on. A group has no page, so its name leads nowhere. */
function EndName({ board, end, target }: { board: Board; end: ArrowEnd; target: EndRef | undefined }) {
  const was = useAppStore((s) => s.previousBoard)
  if (target === undefined) return <span className={styles.nowhere}>No part</span>
  if (target.type === 'missing')
    return (
      <span>
        <s className={styles.gone}>{endName(end, board, was)}</s> left the board
      </span>
    )
  return target.type === 'group' ? <span>{target.label}</span> : <RefName target={target} />
}

function RefName({ target }: { target: Ref | MissingRef }) {
  const { choose } = usePanel()
  if (target.type === 'missing') return <span className={styles.gone}>{target.id}</span>
  if (target.type === 'relationship')
    return (
      <button type="button" className={styles.partLink} onClick={() => choose({ type: 'relationship', id: target.id })}>
        <span className={styles.partName}>{target.label}</span>
      </button>
    )
  return <PartLink id={target.id} name={target.label} />
}

/** Names in running text. A long list shows the first few, with a button for the rest. */
const NAMES_SHOWN = 4

function RefNames({ refs }: { refs: readonly Ref[] }) {
  return <Joined items={refs} render={(ref) => <RefName target={ref} />} limit={NAMES_SHOWN} />
}

/** Something drawn on the whiteboard, and what the agent will be told about it. */
export function MarkView({ board, mark }: { board: Board; mark: Mark }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const { close } = usePanel()
  const { layer } = useAppStore(useShallow((s) => ({ layer: s.layer })))
  const camera = useContext(CameraSlotContext)
  if (!layer) return null
  const word = MARK_WORDS[mark.kind]
  const icon = MARK_ICONS[mark.kind]
  // Read against the lines the map draws now, as the feedback will be.
  const scene = camera.get()?.scene()
  const told = describeMarkFor(board, layer, mark, scene)
  const facts: { label: string; value: ReactNode }[] = []
  if (mark.kind === 'arrow') {
    const ends = arrowEnds(board, layer, mark, scene)
    facts.push({ label: 'From', value: <EndName board={board} end={mark.from} target={ends.from} /> })
    facts.push({ label: 'To', value: <EndName board={board} end={mark.to} target={ends.to} /> })
  } else if (typeof told === 'string' || told.type === 'arrow') {
    // Nothing the agent could use, so there are no facts to list.
  } else {
    if (told.encloses.length > 0) facts.push({ label: 'Around', value: <RefNames refs={told.encloses} /> })
    if (told.touches.length > 0) facts.push({ label: 'Touches', value: <RefNames refs={told.touches} /> })
  }
  const remove = () => {
    dispatch({ type: 'markDeleted', id: mark.id })
    deletedToast(deletedMessage({ type: 'mark', kind: mark.kind }), dispatch, store)
  }
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading icon={icon}>{word}</Heading>
        <Props>
          {facts.map((f) => (
            <Prop key={f.label} label={f.label}>
              <span className={styles.factValue}>{f.value}</span>
            </Prop>
          ))}
          <Status board={board} entry={{ type: 'mark', item: mark }} leftOut={typeof told === 'string' ? told : undefined} />
        </Props>
      </div>
      <NoteField
        id={mark.id}
        value={mark.note ?? ''}
        onSave={(note) => {
          const { note: _old, ...rest } = mark
          dispatch({ type: 'markChanged', id: mark.id, mark: note ? { ...rest, note } : rest })
        }}
        onLost={(note) => note && dispatch({ type: 'markAdded', mark: { ...mark, note } })}
        onDone={() => close?.go()}
        onDelete={remove}
      />
      <Answer board={board} id={mark.id} />
    </div>
  )
}
