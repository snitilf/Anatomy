import { clsx } from 'clsx'
import { Link2, SquarePlus, Trash2 } from 'lucide-react'
import { Fragment, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { Tip } from '../app/Tip'
import { useKeepTheirs, useWhenLost } from '../app/otherWindow'
import { useAppDispatch, useAppStore } from '../app/store'
import { useUi } from '../app/ui'
import type { Board } from '../board/schema'
import { CameraSlotContext } from '../canvas/cameraContext'
import { describeMarkFor } from '../feedback/build'
import { SKIP_REASON_TEXT } from '../feedback/summary'
import type { MissingRef, Pointed, Ref } from '../feedback/types'
import { LAYER_LIMITS, type UserItem, type Link, type Mark, type Proposal } from '../layer/model'
import { linkStatus } from '../layer/status'
import { StatusGlyph, StatusWord } from '../status/StatusGlyph'
import { itemState } from '../status/state'
import { MARK_WORDS } from '../layer/markWords'
import { MARK_ICONS } from './markIcons'
import { deletedMessage } from '../notes/deletedName'
import { deletedToast } from '../notes/undoToast'
import { DangerButton, GoToPart, Group, Heading, PartLink, PickerValue, Prop, Props } from './bits'
import { ConnectionsBlock } from './ConnectionsBlock'
import { partName } from './names'
import { answerFor } from './answers'
import { ItemAnswer } from './notes'
import { usePanel } from './panelContext'
import { Picker } from './Picker'
import { partItems } from './pickerItems'
import styles from './view.module.css'

/** A text field that saves when it loses focus or on Enter. */
function SavedField({
  id,
  label,
  value,
  placeholder,
  max,
  multiline = false,
  bare = false,
  inline = false,
  focusOnAsk = false,
  onSave,
  onLost,
}: {
  /** The item that the value is of. */
  id: string
  label: string
  value: string
  placeholder?: string
  max: number
  multiline?: boolean
  /** The label is only for assistive technology, because a group or a row names the field. */
  bare?: boolean
  /** One line in a row's value column, with no label of its own. */
  inline?: boolean
  /** The note command (C) moves focus here, as it does to the composer of a part. */
  focusOnAsk?: boolean
  onSave: (value: string) => void
  /** Puts the item back with the value, when another window deleted it while the user was typing. */
  onLost: (value: string) => void
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const asked = useUi((u) => u.composer)
  const lastAsked = useRef(asked)
  useEffect(() => {
    if (asked === lastAsked.current) return
    lastAsked.current = asked
    if (focusOnAsk) field.current?.focus()
  }, [asked, focusOnAsk])
  const [draft, setDraft] = useState(value)
  /** What the draft was made from. */
  const [shown, setShown] = useState(value)
  const text = draft.trim()
  // A change from elsewhere, such as undo, replaces the draft, unless the user is typing.
  if (shown !== value && (draft === shown || text === value)) {
    setShown(value)
    setDraft(value)
  }
  const keepTheirs = useKeepTheirs()
  useWhenLost(id, () => {
    if (text !== shown.trim()) onLost(text)
  })
  const save = () => {
    if (text === value) return
    if (text === shown.trim()) {
      setShown(value)
      setDraft(value)
      return
    }
    keepTheirs(shown, value)
    onSave(text)
  }
  const common = {
    'aria-label': label,
    name: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    placeholder: placeholder ?? label,
    value: draft,
    maxLength: max,
    onBlur: save,
  }
  return (
    <label className={inline ? styles.inline : styles.field}>
      <span className={bare ? 'sr-only' : styles.label}>{label}</span>
      {multiline ? (
        <textarea
          {...common}
          ref={field}
          className={styles.textarea}
          rows={3}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') save()
          }}
        />
      ) : (
        <input
          {...common}
          className={styles.input}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
          }}
        />
      )}
    </label>
  )
}

function DeleteButton({ label, onDelete }: { label: string; onDelete: () => void }) {
  return (
    <DangerButton icon={Trash2} onClick={onDelete}>
      {label}
    </DangerButton>
  )
}

/** The agent's answer to the item, when it has one. */
function Answer({ board, id }: { board: Board; id: string }) {
  const answer = useAppStore((s) => answerFor(s.layer, id))
  if (!answer) return null
  return (
    <Group name="answer" title="Agent's answer">
      <div className={styles.flush}>
        <ItemAnswer board={board} id={id} />
      </div>
    </Group>
  )
}

/** Whether the item went to the agent. `leftOut` is set for a mark that a send would skip, and reads as Left out until it is sent. */
function Status({ board, entry, leftOut }: { board: Board; entry: UserItem; leftOut?: string | undefined }) {
  const state = useAppStore((s) => (s.layer ? itemState(board, s.layer, entry, leftOut ? new Set([entry.item.id]) : undefined) : 'unsent'))
  return (
    <Prop label="Status">
      {state === 'skipped' && leftOut ? (
        <Tip label={leftOut}>
          <span>
            <StatusWord state={state} />
          </span>
        </Tip>
      ) : (
        <StatusWord state={state} />
      )}
      {state === 'skipped' && leftOut && <span className="sr-only">{leftOut}</span>}
    </Prop>
  )
}

/** A link the user drew between two parts. */
export function LinkView({ board, link }: { board: Board; link: Link }) {
  const dispatch = useAppDispatch()
  const proposals = useAppStore((s) => s.layer?.proposals ?? [])
  const name = (id: string) => partName(board, id, proposals)
  const broken = linkStatus(board, { proposals }, link) === 'needs-relinking'
  const missing = name(link.from) === undefined ? 'from' : 'to'
  const remove = () => {
    dispatch({ type: 'linkDeleted', id: link.id })
    deletedToast(deletedMessage({ type: 'link' }), dispatch)
  }
  const end = (which: 'from' | 'to') => {
    const label = which === 'from' ? 'From' : 'To'
    const other = which === 'from' ? link.to : link.from
    const shown = name(link[which]) ?? link[which]
    return (
      <Prop label={label}>
        <Picker
          label={label}
          title={`${label}: ${shown}`}
          className={clsx(buttons.button, buttons.quiet, buttons.small, styles.pickerValue)}
          trigger={<PickerValue>{shown}</PickerValue>}
          items={partItems(board, proposals, other)}
          onPick={(part) => dispatch({ type: 'linkEdited', id: link.id, change: { [which]: part } })}
        />
        <GoToPart id={link[which]} name={name(link[which])} />
      </Prop>
    )
  }
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading icon={Link2}>{link.label || 'Link'}</Heading>
      </div>
      <Props>
        <Prop label="Label">
          <SavedField
            id={link.id}
            label="Label"
            bare
            inline
            value={link.label}
            max={LAYER_LIMITS.linkLabel}
            onSave={(label) => dispatch({ type: 'linkEdited', id: link.id, change: { label } })}
            onLost={(label) => dispatch({ type: 'linkAdded', ...link, label, now: new Date(link.createdAt) })}
          />
        </Prop>
        {end('from')}
        {end('to')}
        <Status board={board} entry={{ type: 'link', item: link }} />
      </Props>
      {broken && (
        <p className={styles.notice} data-tone="danger">
          <StatusGlyph state="relinking" withWord />
          {link[missing]} was removed.
        </p>
      )}
      <Answer board={board} id={link.id} />
      <DeleteButton label="Delete" onDelete={remove} />
    </div>
  )
}

function RefName({ target }: { target: Ref | MissingRef | Pointed }) {
  const { choose } = usePanel()
  if (target.type === 'point') return <>empty space</>
  if (target.type === 'missing') return <span className={styles.gone}>{target.id}</span>
  if (target.type === 'relationship')
    return (
      <button type="button" className={styles.partLink} onClick={() => choose({ type: 'relationship', id: target.id })}>
        {target.label}
      </button>
    )
  return <PartLink id={target.id} name={target.label} />
}

/** Names in running text. A long list shows the first few, with a button for the rest. */
const NAMES_SHOWN = 4

function Joined({ refs }: { refs: readonly Ref[] }) {
  const [open, setOpen] = useState(false)
  const cut = refs.length > NAMES_SHOWN + 1
  const clamped = cut && !open
  const shown = clamped ? refs.slice(0, NAMES_SHOWN) : refs
  return (
    <>
      <span>
        {shown.map((ref, i) => (
          <Fragment key={ref.id}>
            {i > 0 && (i === shown.length - 1 && !clamped ? ' and ' : ', ')}
            <RefName target={ref} />
          </Fragment>
        ))}
      </span>
      {cut && (
        <button type="button" className={clsx(buttons.button, buttons.link, buttons.small, styles.more)} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : `Show ${refs.length - NAMES_SHOWN} more`}
        </button>
      )}
    </>
  )
}

/** Something drawn on the whiteboard, and what the agent will be told about it. */
export function MarkView({ board, mark }: { board: Board; mark: Mark }) {
  const dispatch = useAppDispatch()
  const { layer } = useAppStore(useShallow((s) => ({ layer: s.layer })))
  const camera = useContext(CameraSlotContext)
  if (!layer) return null
  const word = MARK_WORDS[mark.kind]
  const icon = MARK_ICONS[mark.kind]
  // Read against the lines the map draws now, as the feedback will be.
  const told = describeMarkFor(board, layer, mark, camera.get()?.scene())
  const skip = typeof told === 'string' ? told : undefined
  const facts: { label: string; value: ReactNode }[] = []
  if (typeof told === 'string') {
    // Nothing the agent could use, so there are no facts to list.
  } else if (told.type === 'drawing' || told.type === 'shape') {
    if (told.encloses.length > 0) facts.push({ label: 'Around', value: <Joined refs={told.encloses} /> })
    if (told.touches.length > 0) facts.push({ label: 'Touches', value: <Joined refs={told.touches} /> })
  } else if (told.type === 'arrow') {
    facts.push({ label: 'From', value: <RefName target={told.from} /> }, { label: 'To', value: <RefName target={told.to} /> })
  } else if ((told.type === 'text' || told.type === 'sticky') && told.on.length > 0) {
    facts.push({ label: 'On', value: <Joined refs={told.on} /> })
  }
  const change = (next: Partial<Mark>) => dispatch({ type: 'markChanged', id: mark.id, mark: { ...mark, ...next } as Mark })
  const remove = () => {
    dispatch({ type: 'markDeleted', id: mark.id })
    deletedToast(deletedMessage({ type: 'mark', kind: mark.kind }), dispatch)
  }
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading icon={icon}>{word}</Heading>
      </div>
      <Props>
        {facts.map((f) => (
          <Prop key={f.label} label={f.label}>
            <span className={styles.factValue}>{f.value}</span>
          </Prop>
        ))}
        <Status board={board} entry={{ type: 'mark', item: mark }} leftOut={skip ? SKIP_REASON_TEXT[skip] : undefined} />
      </Props>
      {(mark.kind === 'text' || mark.kind === 'sticky') && (
        <Group name="mark-text" title="Text">
          <SavedField
            id={mark.id}
            label="Text"
            bare
            value={mark.text}
            max={LAYER_LIMITS.markText}
            multiline
            onSave={(text) => (text || mark.kind === 'sticky' ? change({ text }) : undefined)}
            onLost={(text) => dispatch({ type: 'markAdded', mark: { ...mark, text } })}
          />
        </Group>
      )}
      <Group name="note" title="Note">
        <SavedField
          id={mark.id}
          label="Note"
          bare
          placeholder="What should the agent do with this?"
          focusOnAsk
          value={mark.note ?? ''}
          max={LAYER_LIMITS.noteText}
          multiline
          onSave={(note) => {
            const { note: _old, ...rest } = mark
            dispatch({ type: 'markChanged', id: mark.id, mark: (note ? { ...rest, note } : rest) as Mark })
          }}
          onLost={(note) => note && dispatch({ type: 'markAdded', mark: { ...mark, note } })}
        />
        {skip && <p className={styles.notice}>Add a note, or draw it around a part.</p>}
      </Group>
      <Answer board={board} id={mark.id} />
      <DeleteButton label="Delete" onDelete={remove} />
    </div>
  )
}

/** A new part the user sketched. */
export function ProposalView({ board, proposal }: { board: Board; proposal: Proposal }) {
  const dispatch = useAppDispatch()
  const remove = () => {
    dispatch({ type: 'proposalDeleted', id: proposal.id })
    deletedToast(deletedMessage({ type: 'proposal' }), dispatch)
  }
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading icon={SquarePlus}>{proposal.label}</Heading>
        <p className={styles.eyebrow}>
          <span>New part</span>
        </p>
      </div>
      <Props>
        <Prop label="Name">
          <SavedField
            id={proposal.id}
            label="Name"
            bare
            inline
            value={proposal.label}
            max={LAYER_LIMITS.partLabel}
            onSave={(label) => label && dispatch({ type: 'proposalChanged', id: proposal.id, change: { label } })}
            onLost={(label) => label && dispatch({ type: 'proposalAdded', proposal: { ...proposal, label } })}
          />
        </Prop>
        <Status board={board} entry={{ type: 'proposal', item: proposal }} />
      </Props>
      <Group name="summary" title="Summary">
        <SavedField
          id={proposal.id}
          label="Summary"
          bare
          value={proposal.summary}
          max={LAYER_LIMITS.partSummary}
          multiline
          onSave={(summary) => dispatch({ type: 'proposalChanged', id: proposal.id, change: { summary } })}
          onLost={(summary) => dispatch({ type: 'proposalAdded', proposal: { ...proposal, summary } })}
        />
      </Group>
      <ConnectionsBlock partId={proposal.id} />
      <Answer board={board} id={proposal.id} />
      <DeleteButton label="Delete" onDelete={remove} />
    </div>
  )
}
