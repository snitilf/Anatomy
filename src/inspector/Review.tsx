import { clsx } from 'clsx'
import { ArrowRight } from '../icons/icons'
import { useId, useRef, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import rowsCss from '../app/rows.module.css'
import type { Action, Selection } from '../app/state'
import { useEditing } from '../app/drafts'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUiApi } from '../app/ui'
import { useCommands } from '../commands/context'
import { frontReviewCard, reviewRow } from '../commands/list'
import type { Board } from '../board/schema'
import type { BoardDiff } from '../layer/diff'
import { type ArchiveEntry, type UserItem, type Layer, type Note } from '../layer/model'
import { noteStatus } from '../layer/status'
import { adoptedNow, hasChanges, pendingAnswers, roundApproved, roundCounts, roundLine, reviewGroups } from '../layer/round'
import { sameSelection, selectionOf } from '../notes/review'
import { approveRound, deletedToast } from '../notes/undoToast'
import { answerFor } from './answers'
import { RevisionMark } from '../status/RevisionMark'
import { REVISION_WORDS } from '../status/revisionWords'
import { Group, Heading, SubHead } from './bits'
import { useDrafts } from '../app/drafts'
import { Drafts } from './Drafts'
import { MARK_WORDS, markTitle } from '../layer/markWords'
import { targetName } from '../notes/targets'
import { AgentAnswer, NoteBlock, NoteEditor, StatusLine, YouLine } from './notes'
import notes from './notes.module.css'
import { usePanel } from './panelContext'
import { spotOf, spotProps } from './spotlight'
import styles from './view.module.css'
import { useGoToStep } from './walkthroughStep'

function aboutName(board: Board, entry: UserItem): string {
  return entry.type === 'note' ? targetName(board, entry.item.target) : MARK_WORDS[entry.item.kind]
}

/** A drawing with no words of the user is named by its kind, so its "You" line would only say the name again. */
const saysOnlyItsName = (entry: UserItem) => entry.type === 'mark' && markTitle(entry.item) === MARK_WORDS[entry.item.kind]

/** The start of a thread: the name of what the item is about, and a press shows the item on the map. */
function ThreadHead({ board, entry, id, onShow }: { board: Board; entry: UserItem; id?: string | undefined; onShow?: () => void }) {
  const previous = useAppStore((s) => s.previousBoard)
  // A part that left the board is named as it was.
  const gone = entry.type === 'note' && noteStatus(board, entry.item) === 'needs-relinking'
  const name = (
    <span id={id} className={clsx(styles.rowTitle, styles.wraps, notes.aboutName)}>
      {aboutName(gone ? (previous ?? board) : board, entry)}
    </span>
  )
  if (!onShow) return <p className={clsx(rowsCss.row, rowsCss.nav, notes.feedRow, styles.staticRow)}>{name}</p>
  return (
    <button
      type="button"
      className={clsx(rowsCss.row, rowsCss.nav, notes.feedRow)}
      data-review-item={entry.item.id}
      onClick={onShow}
      {...spotProps(spotOf(selectionOf(entry)))}
    >
      {name}
    </button>
  )
}

/** The quiet text actions under a card that left the map: Restore and Delete. */
const textAction = clsx(buttons.button, buttons.link, buttons.small, notes.textAction)

/** An item that left the map, with the answer it left with, and the way back. */
function ArchivedItem({ board, entry, deletable = false }: { board: Board; entry: ArchiveEntry; deletable?: boolean }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const item = { type: entry.type, item: entry.item } as UserItem
  return (
    <li className={notes.feedItem}>
      <ThreadHead board={board} entry={item} />
      {!saysOnlyItsName(item) && <YouLine entry={item} />}
      <AgentAnswer board={board} answer={entry.response} />
      <div className={notes.feedActions}>
        <button type="button" className={textAction} onClick={() => dispatch({ type: 'archiveRestored', id: entry.item.id })}>
          Restore
        </button>
        {deletable && (
          <button
            type="button"
            className={textAction}
            data-tone="danger"
            onClick={() => {
              dispatch({ type: 'archiveDropped', id: entry.item.id })
              deletedToast('Deleted from the archive', dispatch, store)
            }}
          >
            Delete
          </button>
        )}
      </div>
    </li>
  )
}

/** What the actions in a card's state line hand back: one that keeps the card, and one that is about to remove it. */
interface Settling {
  onSettled?: (() => void) | undefined
  onRemove?: (() => () => void) | undefined
}

/** An answered item whose target changed or left the board says so inside its card, since the card is its one place in the review. */
function TargetState({
  board,
  entry,
  onEdit,
  editing,
  onSettled,
  onRemove,
}: { board: Board; entry: UserItem; onEdit: () => void; editing: boolean } & Settling) {
  if (entry.type !== 'note') return null
  const status = noteStatus(board, entry.item)
  return status === 'current' ? null : (
    <StatusLine note={entry.item} status={status} board={board} onEdit={onEdit} editing={editing} onSettled={onSettled} onRemove={onRemove} />
  )
}

const quietAction = clsx(buttons.button, buttons.quiet, buttons.small)

/**
 * One answer that waits for a decision: the user's words, the agent's answer, and the three ways to settle it.
 * Keep leaves both on the map, Dismiss archives them, and Reply writes a follow-up where the item lives.
 */
function PendingItem({ board, layer, entry }: { board: Board; layer: Layer; entry: UserItem }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const { context } = useCommands()
  const { choose } = usePanel()
  const goToStep = useGoToStep()
  const titleId = useId()
  const show = () => (entry.type === 'note' && entry.item.target.type === 'step' ? goToStep(entry.item.target, choose) : choose(selectionOf(entry)))
  const keepRef = useRef<HTMLButtonElement>(null)
  const { editing, asked, setEditing } = useEditing(entry.item.id)
  const answer = answerFor(layer, entry.item.id)
  if (!answer) return null
  const editingNote = editing && entry.type === 'note'
  // The words name the card's actions. While they are in the note field, the field is named instead, so nothing points
  // at words that are not on the page.
  const describedBy = editingNote ? undefined : titleId
  const bare = saysOnlyItsName(entry)

  /**
   * Where the focus goes once this card leaves the list: to the next card, or the one before when this was the last, or to
   * the list when none is left. When this item was the one on the map, the next card comes to the front there too.
   * It is worked out while the card is still here, and the returned step moves the focus after the change.
   */
  function handOff(): () => void {
    const pending = pendingAnswers(layer)
    const at = pending.findIndex((e) => e.item.id === entry.item.id)
    const next = pending[at + 1] ?? pending[at - 1]
    const onMap = sameSelection(store.getState().selection, selectionOf(entry))
    return () => {
      if (next && onMap) {
        frontReviewCard(context(), next.item.id)
        return
      }
      // Without a card left, the heading of the list, or the title of Review once the list is gone.
      requestAnimationFrame(() =>
        (
          (next && reviewRow(next.item.id)) ??
          document.querySelector<HTMLElement>('[aria-label=Answers] [aria-expanded]') ??
          document.querySelector<HTMLElement>('[aria-label=Sidebar] [data-scroll] h2')
        )?.focus(),
      )
    }
  }

  /** Keeps or dismisses the item, and hands the focus on. */
  function settle(action: Action) {
    const leave = handOff()
    dispatch(action)
    leave()
  }

  /** Still true or Attach to took the card's state line away, with the focus in it: the focus stays in the card, on Keep, or on the title when the card is gone. */
  const stay = () => requestAnimationFrame(() => (keepRef.current ?? document.querySelector<HTMLElement>('[aria-label=Sidebar] [data-scroll] h2'))?.focus())

  /** The note field closed, by Save, Cancel, or Escape: the focus goes back to the words it held. */
  function closeEditor() {
    setEditing(false)
    requestAnimationFrame(() => reviewRow(entry.item.id)?.focus())
  }

  function reply() {
    if (entry.type === 'note' && entry.item.target.type === 'step') {
      goToStep(entry.item.target, choose)
      // At mid width a walkthrough closes the drawer, and the note field is in it.
      ui.setSidebarOpen(true)
    } else dispatch({ type: 'select', selection: selectionOf(entry) })
    ui.setTab('details')
    // The view of the item comes up first; then the note field on it opens empty, as a question when it follows one up.
    // A draft that already waits there keeps its words.
    if (entry.type === 'note') requestAnimationFrame(() => ui.askComposer({ kind: entry.item.kind }))
  }

  return (
    <li className={notes.feedItem}>
      <ThreadHead board={board} entry={entry} id={bare ? titleId : undefined} onShow={show} />
      {bare ? null : editingNote ? (
        <NoteEditor note={entry.item} focus={asked} onClose={closeEditor} />
      ) : (
        <YouLine
          entry={entry}
          id={titleId}
          whole
          // A press on the words shows the item as a press on the name does, unless it is on a button or ends a selection.
          onClick={(e) => !(e.target as Element).closest('button') && window.getSelection()?.isCollapsed !== false && show()}
          {...spotProps(spotOf(selectionOf(entry)))}
        />
      )}
      <AgentAnswer board={board} answer={answer} />
      <TargetState board={board} entry={entry} onEdit={() => setEditing(true)} editing={editingNote} onSettled={stay} onRemove={handOff} />
      <div className={clsx(notes.feedActions, notes.decide)}>
        <button
          type="button"
          ref={keepRef}
          className={clsx(buttons.button, buttons.small)}
          aria-describedby={describedBy}
          onClick={() => settle({ type: 'answerKept', id: entry.item.id })}
        >
          Keep
        </button>
        <button
          type="button"
          className={quietAction}
          aria-describedby={describedBy}
          onClick={() => settle({ type: 'itemsArchived', answers: [{ id: entry.item.id, response: answer }], now: new Date() })}
        >
          Dismiss
        </button>
        <button type="button" className={quietAction} aria-describedby={describedBy} onClick={reply}>
          Reply
        </button>
      </div>
    </li>
  )
}

/** The answers that wait for a decision. */
function Answers({ board, layer }: { board: Board; layer: Layer }) {
  const pending = pendingAnswers(layer)
  if (pending.length === 0) return null
  return (
    <Group name="answers" title="Answers" count={pending.length}>
      <ul className={notes.feed}>
        {pending.map((entry) => (
          <PendingItem key={entry.item.id} board={board} layer={layer} entry={entry} />
        ))}
      </ul>
    </Group>
  )
}

/** What the agent took over in this revision: nothing to decide, and restorable. */
function Adopted({ board, layer }: { board: Board; layer: Layer }) {
  const adopted = adoptedNow(board, layer)
  if (adopted.length === 0) return null
  return (
    <Group name="adopted" title="Adopted" count={adopted.length}>
      <ul className={notes.feed}>
        {adopted.map((entry) => (
          <ArchivedItem key={entry.item.id} board={board} entry={entry} />
        ))}
      </ul>
    </Group>
  )
}

/** Everything archived before this revision's answers: dismissed items and earlier adoptions. Closed, and restorable. */
function Archive({ board, layer }: { board: Board; layer: Layer }) {
  const now = new Set(adoptedNow(board, layer))
  const older = layer.archive.filter((e) => !now.has(e)).reverse()
  if (older.length === 0) return null
  return (
    <Group name="archive" title="Archive" count={older.length} defaultOpen={false}>
      <ul className={notes.feed}>
        {older.map((entry) => (
          <ArchivedItem key={entry.item.id} board={board} entry={entry} deletable />
        ))}
      </ul>
    </Group>
  )
}

function NoteGroup({
  board,
  name,
  title,
  list,
  showTarget = false,
}: {
  board: Board
  name: string
  title: string
  list: Note[]
  showTarget?: boolean | undefined
}) {
  if (list.length === 0) return null
  return (
    <Group name={name} title={title} count={list.length}>
      <ul className={notes.list}>
        {list.map((note) => (
          <NoteBlock key={note.id} note={note} board={board} showTarget={showTarget} />
        ))}
      </ul>
    </Group>
  )
}

function Changes({ board, previous, changes }: { board: Board; previous: Board | undefined; changes: BoardDiff }) {
  const { choose } = usePanel()
  const was = previous ?? board
  const names = (b: Board, id: string) => b.components.find((c) => c.id === id)?.label ?? id
  const line = (b: Board, id: string) => {
    const r = b.relationships.find((x) => x.id === id)
    return r ? `${r.label}: ${names(b, r.from)} to ${names(b, r.to)}` : id
  }
  const row = (key: string, gone: string | false, selection: Selection, inner: ReactNode) => (
    <li key={key}>
      {gone === false ? (
        <button type="button" className={rowsCss.row} onClick={() => choose(selection)} {...spotProps(spotOf(selection))}>
          {inner}
        </button>
      ) : (
        <span className={clsx(rowsCss.row, styles.staticRow, styles.gone)}>{gone}</span>
      )}
    </li>
  )
  const groups = [
    { kind: 'new', parts: changes.added.components, lines: changes.added.relationships, removed: false },
    { kind: 'changed', parts: changes.changed.components, lines: changes.changed.relationships, removed: false },
    { kind: 'removed', parts: changes.removed.components, lines: changes.removed.relationships, removed: true },
  ] as const
  return (
    <Group name="changes" title={`Changed in revision ${board.revision}`}>
      {changes.boardChanged && <p className={styles.empty}>The title, goal, or scope changed.</p>}
      {groups.map((g) =>
        g.parts.length + g.lines.length === 0 ? null : (
          <div key={g.kind}>
            <SubHead count={g.parts.length + g.lines.length} lead={<RevisionMark kind={g.kind} />}>
              {REVISION_WORDS[g.kind]}
            </SubHead>
            {/* A list with no markers loses its list role in some browsers; the role keeps the number of entries read. */}
            <ul className={styles.rows} role="list">
              {g.parts.map((id) =>
                row(`c-${id}`, g.removed && names(was, id), { type: 'component', id }, <span className={styles.rowTitle}>{names(board, id)}</span>),
              )}
              {g.lines.map((id) => {
                const before = was.relationships.find((r) => r.id === id)
                const after = board.relationships.find((r) => r.id === id)
                const moved = before && after && (before.from !== after.from || before.to !== after.to)
                return row(
                  `r-${id}`,
                  g.removed && line(was, id),
                  { type: 'relationship', id },
                  <span className={styles.rowMain}>
                    <span className={styles.rowTitle}>{after?.label ?? id}</span>
                    {moved && before && after ? (
                      <span className={clsx(styles.rowMeta, styles.wraps)}>
                        <s>
                          {names(was, before.from)} to {names(was, before.to)}
                        </s>
                        <ArrowRight className={styles.inlineArrow} size={12} />
                        <span className="sr-only"> now </span>
                        {names(board, after.from)} to {names(board, after.to)}
                      </span>
                    ) : (
                      after && (
                        <span className={styles.rowMeta}>
                          {names(board, after.from)} to {names(board, after.to)}
                        </span>
                      )
                    )}
                  </span>,
                )
              })}
            </ul>
          </div>
        ),
      )}
    </Group>
  )
}

/** Everything that needs a look after a new revision: answers, notes that lost their part, and what changed. */
export function Review() {
  const { board, layer, previous, changes } = useAppStore(
    useShallow((s) => ({ board: s.board, layer: s.layer, previous: s.previousBoard, changes: s.changes })),
  )
  const { drafts } = useDrafts()
  const ui = useUiApi()
  if (!board || !layer) return null
  const { outdated, needsRelinking } = reviewGroups(board, layer)
  const line = roundLine(roundCounts(board, layer, changes))
  const empty = line === undefined && drafts.length === 0
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading>Review</Heading>
        {line !== undefined && <p className={styles.summary}>{line}</p>}
        {empty && (
          <p className={styles.summary}>
            Nothing left to review.{' '}
            <button type="button" className={clsx(buttons.button, buttons.link, buttons.small)} onClick={() => ui.setTab('details')}>
              Back to the map
            </button>
          </p>
        )}
      </div>
      <Drafts board={board} layer={layer} />
      <Answers board={board} layer={layer} />
      <Adopted board={board} layer={layer} />
      <NoteGroup board={board} name="relinking" title="Needs relinking" list={needsRelinking} />
      <NoteGroup board={board} name="outdated" title="Possibly outdated" list={outdated} showTarget />
      {hasChanges(changes) && <Changes board={board} previous={previous} changes={changes} />}
      <Archive board={board} layer={layer} />
    </div>
  )
}

/** The pinned end of the review: one press approves the round, as one step of undo that the toast offers back. */
export function ReviewFooter() {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const { headingRef } = usePanel()
  const { board, layer, changes } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer, changes: s.changes })))
  if (!board || !layer || roundApproved(board, layer)) return null
  const changed = roundCounts(board, layer, changes).changes
  if (changed === 0 && adoptedNow(board, layer).length === 0) return null
  const approve = () => {
    headingRef.current?.focus()
    approveRound(dispatch, store)
  }
  return (
    <div className={notes.footer}>
      <button type="button" className={clsx(buttons.button, buttons.primary, notes.footerAction)} onClick={approve}>
        {changed > 0 ? `Approve ${changed} ${changed === 1 ? 'change' : 'changes'}` : 'Approve'}
      </button>
    </div>
  )
}
