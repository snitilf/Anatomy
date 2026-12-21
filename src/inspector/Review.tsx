import { clsx } from 'clsx'
import { ArrowRight } from 'lucide-react'
import { useId, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import rowsCss from '../app/rows.module.css'
import type { Action } from '../app/state'
import { useEditing } from '../app/drafts'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUiApi } from '../app/ui'
import { useCommands } from '../commands/context'
import { frontReviewCard, reviewRow } from '../commands/list'
import type { Board } from '../board/schema'
import type { BoardDiff } from '../layer/diff'
import { type ArchiveEntry, type UserItem, type Layer, type Note } from '../layer/model'
import { noteStatus } from '../layer/status'
import { adoptedNow, hasChanges, approvedMessage, pendingAnswers, roundApproved, roundCounts, roundLine, reviewGroups } from '../layer/round'
import { sameSelection, selectionOf } from '../notes/review'
import { deletedToast } from '../notes/undoToast'
import { answerFor } from './answers'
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

/** The words of the user's item. */
function itemWords(entry: UserItem): string {
  switch (entry.type) {
    case 'note':
      return entry.item.text
    case 'mark':
      return markTitle(entry.item)
  }
}

/** What the item is about, in words: the part, the connection, the whole board, the step, or the kind of mark. */
function aboutName(board: Board, entry: UserItem): string {
  return entry.type === 'note' ? targetName(board, entry.item.target) : MARK_WORDS[entry.item.kind]
}

/**
 * The start of a thread: the name of what the item is about, and a press shows the item on the map. The user's words and
 * the answer follow it, each led by a plain word ("You", "Agent") so that who spoke never rests on color.
 */
function ThreadHead({ board, entry, reviewId }: { board: Board; entry: UserItem; reviewId?: string }) {
  const { choose } = usePanel()
  const goToStep = useGoToStep()
  const previous = useAppStore((s) => s.previousBoard)
  const step = entry.type === 'note' && entry.item.target.type === 'step' ? entry.item.target : undefined
  // A part that left the board is named as it was.
  const gone = entry.type === 'note' && noteStatus(board, entry.item) === 'needs-relinking'
  const name = <span className={clsx(styles.rowTitle, styles.wraps, notes.aboutName)}>{aboutName(gone ? (previous ?? board) : board, entry)}</span>
  if (reviewId === undefined) return <p className={clsx(rowsCss.row, rowsCss.nav, notes.feedRow, styles.staticRow)}>{name}</p>
  return (
    <button
      type="button"
      className={clsx(rowsCss.row, rowsCss.nav, notes.feedRow)}
      data-review-item={reviewId}
      onClick={() => (step ? goToStep(step, choose) : choose(selectionOf(entry)))}
      {...spotProps(spotOf(selectionOf(entry)))}
    >
      {name}
    </button>
  )
}

const isQuestion = (entry: UserItem) => entry.type === 'note' && entry.item.kind === 'question'

/** The quiet text actions under a card: Restore and Delete, Keep, Dismiss, and Reply. */
const textAction = clsx(buttons.button, buttons.link, buttons.small, notes.textAction)

/** An item that left the map, with the answer it left with, and the way back. */
function ArchivedItem({ board, entry, deletable = false }: { board: Board; entry: ArchiveEntry; deletable?: boolean }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const item = { type: entry.type, item: entry.item } as UserItem
  return (
    <li className={notes.feedItem}>
      <ThreadHead board={board} entry={item} />
      <YouLine words={itemWords(item)} question={isQuestion(item)} />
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
  const keepRef = useRef<HTMLButtonElement>(null)
  const { editing, asked, setEditing } = useEditing(entry.item.id)
  const answer = answerFor(layer, entry.item.id)
  if (!answer) return null
  const editingNote = editing && entry.type === 'note'
  // The words name the card's actions. While they are in the note field, the field is named instead, so nothing points
  // at words that are not on the page.
  const describedBy = editingNote ? undefined : titleId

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
      <ThreadHead board={board} entry={entry} reviewId={entry.item.id} />
      {editingNote ? (
        <NoteEditor note={entry.item} focus={asked} onClose={closeEditor} />
      ) : (
        <YouLine words={itemWords(entry)} question={isQuestion(entry)} id={titleId} />
      )}
      <AgentAnswer board={board} answer={answer} />
      <TargetState board={board} entry={entry} onEdit={() => setEditing(true)} editing={editingNote} onSettled={stay} onRemove={handOff} />
      <div className={notes.feedActions}>
        {answer.status === 'answered' && <span className={notes.yourTurn}>Your turn</span>}
        <button
          type="button"
          ref={keepRef}
          className={textAction}
          aria-describedby={describedBy}
          onClick={() => settle({ type: 'answerKept', id: entry.item.id })}
        >
          Keep
        </button>
        <button
          type="button"
          className={textAction}
          aria-describedby={describedBy}
          onClick={() => settle({ type: 'itemsArchived', answers: [{ id: entry.item.id, response: answer }], now: new Date() })}
        >
          Dismiss
        </button>
        <button type="button" className={textAction} aria-describedby={describedBy} onClick={reply}>
          Reply
        </button>
      </div>
    </li>
  )
}

function Answers({ board, layer }: { board: Board; layer: Layer }) {
  const pending = pendingAnswers(layer)
  const adopted = adoptedNow(board, layer)
  if (pending.length + adopted.length === 0) return null
  return (
    <Group name="answers" title="Answers" count={pending.length + adopted.length}>
      <ul className={notes.feed}>
        {pending.map((entry) => (
          <PendingItem key={entry.item.id} board={board} layer={layer} entry={entry} />
        ))}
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

function NeedsRelinking({ board, needsRelinking }: { board: Board; needsRelinking: Note[] }) {
  if (needsRelinking.length === 0) return null
  return (
    <Group name="relinking" title="Needs relinking" count={needsRelinking.length}>
      <ul className={notes.list}>
        {needsRelinking.map((note) => (
          <NoteBlock key={note.id} note={note} board={board} />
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
  const groups = [
    { title: 'Added', parts: changes.added.components, lines: changes.added.relationships, removed: false },
    { title: 'Changed', parts: changes.changed.components, lines: changes.changed.relationships, removed: false },
    { title: 'Removed', parts: changes.removed.components, lines: changes.removed.relationships, removed: true },
  ]
  return (
    <Group name="changes" title={`Changed in revision ${board.revision}`}>
      {changes.boardChanged && <p className={styles.empty}>The title, goal, or scope changed.</p>}
      {groups.map((g) =>
        g.parts.length + g.lines.length === 0 ? null : (
          <div key={g.title}>
            <SubHead count={g.parts.length + g.lines.length}>{g.title}</SubHead>
            {/* A list with no markers loses its list role in some browsers; the role keeps the number of entries read. */}
            <ul className={styles.rows} role="list">
              {g.parts.map((id) => (
                <li key={`c-${id}`}>
                  {g.removed ? (
                    <span className={clsx(rowsCss.row, styles.staticRow, styles.gone)}>{names(was, id)}</span>
                  ) : (
                    <button type="button" className={rowsCss.row} onClick={() => choose({ type: 'component', id })} {...spotProps({ parts: [id] })}>
                      <span className={styles.rowTitle}>{names(board, id)}</span>
                    </button>
                  )}
                </li>
              ))}
              {g.lines.map((id) => {
                const before = was.relationships.find((r) => r.id === id)
                const after = board.relationships.find((r) => r.id === id)
                const moved = before && after && (before.from !== after.from || before.to !== after.to)
                return (
                  <li key={`r-${id}`}>
                    {g.removed ? (
                      <span className={clsx(rowsCss.row, styles.staticRow, styles.gone)}>{line(was, id)}</span>
                    ) : (
                      <button type="button" className={rowsCss.row} onClick={() => choose({ type: 'relationship', id })} {...spotProps({ edges: [id] })}>
                        <span className={styles.rowMain}>
                          <span className={styles.rowTitle}>{after?.label ?? id}</span>
                          {moved && before && after ? (
                            <span className={clsx(styles.rowMeta, styles.wraps)}>
                              <s>
                                {names(was, before.from)} to {names(was, before.to)}
                              </s>
                              <ArrowRight className={styles.inlineArrow} size={12} strokeWidth={1.5} aria-hidden="true" />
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
                        </span>
                      </button>
                    )}
                  </li>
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
  // The same sentence as the banner.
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
      <NeedsRelinking board={board} needsRelinking={needsRelinking} />
      {outdated.length > 0 && (
        <Group name="outdated" title="Possibly outdated" count={outdated.length}>
          <ul className={notes.list}>
            {outdated.map((note) => (
              <NoteBlock key={note.id} note={note} board={board} showTarget />
            ))}
          </ul>
        </Group>
      )}
      {hasChanges(changes) && <Changes board={board} previous={previous} changes={changes} />}
      <Archive board={board} layer={layer} />
    </div>
  )
}

/**
 * The pinned end of the review: the one action that approves the round. It shows while the round is open and has changes or
 * adopted answers. A press approves at once, as one step of undo that the toast offers back, and the focus moves to the title.
 */
export function ReviewFooter() {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const { headingRef } = usePanel()
  const { board, layer, changes } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer, changes: s.changes })))
  if (!board || !layer || roundApproved(board, layer)) return null
  const changed = roundCounts(board, layer, changes).changes
  if (changed === 0 && adoptedNow(board, layer).length === 0) return null
  const approve = () => {
    // A second press before the button is gone does nothing: the round is approved already.
    const now = store.getState()
    if (!now.board || roundApproved(now.board, now.layer)) return
    const message = approvedMessage(now.changes)
    headingRef.current?.focus()
    dispatch({ type: 'roundApproved' })
    deletedToast(message, dispatch, store)
  }
  return (
    <div className={notes.footer}>
      <button type="button" className={clsx(buttons.button, buttons.primary, notes.footerAction)} onClick={approve}>
        {changed > 0 ? `Approve ${changed} ${changed === 1 ? 'change' : 'changes'}` : 'Approve'}
      </button>
    </div>
  )
}
