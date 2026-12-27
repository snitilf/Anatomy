import { clsx } from 'clsx'
import { ArrowRight } from '../icons/icons'
import { createElement, useId, useRef, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import rowsCss from '../app/rows.module.css'
import type { Action, Selection } from '../app/state'
import { useDrafts, useEditing } from '../app/drafts'
import { CappedList } from '../app/Fold'
import { showOnMap } from '../app/stepBack'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUiApi } from '../app/ui'
import { useCommands } from '../commands/context'
import { frontAnswer, threadRow } from '../commands/list'
import type { Board } from '../board/schema'
import type { BoardDiff } from '../layer/diff'
import type { ArchiveEntry, Layer, Mark, UserItem } from '../layer/model'
import { noteStatus } from '../layer/status'
import { adoptedNow, hasChanges, pendingAnswers, plural, roundApproved, roundCounts } from '../layer/round'
import { sameSelection, selectionOf } from '../notes/review'
import { deletedMessage, thingWord, type Deleted } from '../notes/deletedName'
import { approveRound, deletedToast, DISMISSED, KEPT } from '../notes/undoToast'
import { answerFor } from './answers'
import type { SkipReason } from '../feedback/types'
import { SKIP_WORDS } from './skipWords'
import { StatusWord } from '../status/StatusGlyph'
import { RevisionMark } from '../status/RevisionMark'
import { REVISION_WORDS } from '../status/revisionWords'
import { Group, Heading, SubHead } from './bits'
import { DraftItem } from './Drafts'
import { MARK_ICONS } from './markIcons'
import { draftsOf } from './draftsOf'
import { markName } from '../layer/markWords'
import { hasPage, targetName } from '../notes/targets'
import { AgentAnswer, NoteBlock, NoteEditor, NoteText, StatusLine, YouLine } from './notes'
import notes from './notes.module.css'
import { shortDate } from './names'
import { usePanel } from './panelContext'
import { spotOf, spotProps } from './spotlight'
import styles from './view.module.css'
import { useNoteSections } from './useNoteSections'
import { useGoToStep } from './walkthroughStep'

function aboutName(board: Board, entry: UserItem, was?: Board): string {
  return entry.type === 'note' ? targetName(board, entry.item.target) : markName(entry.item, board, was)
}

/** A drawing with no words of the user has only its name, so it has no "You" line. */
const saysOnlyItsName = (entry: UserItem) => entry.type === 'mark' && entry.item.note === undefined

/** The start of a thread: the name of what the item is about, and a press shows the item on the map. */
function ThreadHead({ board, entry, id, onShow }: { board: Board; entry: UserItem; id?: string | undefined; onShow?: () => void }) {
  const previous = useAppStore((s) => s.previousBoard)
  // A part that left the board is named as it was.
  const gone = entry.type === 'note' && noteStatus(board, entry.item) === 'needs-relinking'
  const name = (
    <span id={id} className={clsx(styles.rowTitle, styles.wraps, notes.aboutName)}>
      {aboutName(gone ? (previous ?? board) : board, entry, previous)}
    </span>
  )
  if (!onShow || (entry.type === 'note' && !hasPage(board, entry.item.target)))
    return <p className={clsx(rowsCss.row, rowsCss.nav, notes.feedRow, styles.staticRow)}>{name}</p>
  return (
    <button
      type="button"
      className={clsx(rowsCss.row, rowsCss.nav, notes.feedRow)}
      data-thread={entry.item.id}
      onClick={onShow}
      {...spotProps(spotOf(selectionOf(entry)))}
    >
      {name}
    </button>
  )
}

/** Shows an item where it is: a note on a step plays the step, and everything else is selected on the map. */
function useShow() {
  const { choose } = usePanel()
  const goToStep = useGoToStep()
  return (entry: UserItem) => (entry.type === 'note' && entry.item.target.type === 'step' ? goToStep(entry.item.target, choose) : choose(selectionOf(entry)))
}

/** Reply: the page of the item comes up, and then the field where the user writes on it, which for a drawing is the one of its words. */
function useReply() {
  const dispatch = useAppDispatch()
  const ui = useUiApi()
  const { choose } = usePanel()
  const goToStep = useGoToStep()
  return (entry: UserItem) => {
    if (entry.type === 'note' && entry.item.target.type === 'step') {
      goToStep(entry.item.target, choose)
      // At mid width a walkthrough closes the drawer, and the note field is in it.
      ui.setSidebarOpen(true)
    } else dispatch({ type: 'select', selection: selectionOf(entry), alone: true })
    ui.setTab('details')
    // The view of the item comes up first; then the field on it takes the focus. A note opens empty, as a question when it
    // follows one up, and a draft that already waits there keeps its words.
    requestAnimationFrame(() => ui.askComposer(entry.type === 'note' ? { kind: entry.item.kind } : undefined))
  }
}

/** The quiet text actions under a card that left the map: Restore, Reply and Delete. */
const textAction = clsx(buttons.button, buttons.link, buttons.small, notes.textAction)

/** An item that left the map, with the answer it left with, and the way back. */
function ArchivedItem({ board, entry, deletable = false }: { board: Board; entry: ArchiveEntry; deletable?: boolean }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const item = { type: entry.type, item: entry.item } as UserItem
  const replyTo = useReply()
  const thing: Deleted = item.type === 'mark' ? { type: 'mark', kind: item.item.kind } : { type: item.item.kind }
  /** Replies to a drawing that asked back. Its words are on its own page, so it comes back to the map first. */
  function reply() {
    dispatch({ type: 'archiveRestored', id: entry.item.id })
    const mark = store.getState().layer?.marks.find((m) => m.id === entry.item.id)
    if (mark) replyTo({ type: 'mark', item: mark })
  }
  return (
    <li className={notes.feedItem}>
      <ThreadHead board={board} entry={item} />
      {!saysOnlyItsName(item) && <YouLine entry={item} />}
      <AgentAnswer board={board} answer={entry.response} />
      <div className={notes.feedActions}>
        <button type="button" className={textAction} onClick={() => dispatch({ type: 'archiveRestored', id: entry.item.id })}>
          {`Restore ${thingWord(thing).toLowerCase()}`}
        </button>
        {entry.type === 'mark' && entry.response.status === 'answered' && (
          <button type="button" className={textAction} onClick={reply}>
            Reply
          </button>
        )}
        {deletable && (
          <button
            type="button"
            className={textAction}
            data-tone="danger"
            onClick={() => {
              dispatch({ type: 'archiveDropped', id: entry.item.id })
              deletedToast(deletedMessage(thing), dispatch, store)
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

/** An answered item whose target changed or left the board says so inside its card, since the card is its one place on the page. */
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
 * Keep leaves both on the map, Dismiss archives them, and Reply writes a follow-up where the item lives. `fresh` is for words
 * that were changed after the answer, which go with the next send.
 */
function PendingItem({ board, layer, entry, fresh }: { board: Board; layer: Layer; entry: UserItem; fresh: boolean }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const { context } = useCommands()
  const replyTo = useReply()
  const titleId = useId()
  const showItem = useShow()
  const show = () => showItem(entry)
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
        frontAnswer(context(), next.item.id)
        return
      }
      // Without a card left, the heading of the list, or the title of the page once the list is gone.
      requestAnimationFrame(() =>
        (
          (next && threadRow(next.item.id)) ??
          document.querySelector<HTMLElement>('[aria-label="New answers"] [aria-expanded]') ??
          document.querySelector<HTMLElement>('[aria-label=Sidebar] [data-scroll] h2')
        )?.focus(),
      )
    }
  }

  /** Keeps or dismisses the item, with the way back, and hands the focus on. */
  function settle(action: Action, message: string) {
    const leave = handOff()
    dispatch(action)
    deletedToast(message, dispatch, store)
    leave()
  }

  /** Still true or Attach to took the card's state line away, with the focus in it: the focus stays in the card, on Keep, or on the title when the card is gone. */
  const stay = () => requestAnimationFrame(() => (keepRef.current ?? document.querySelector<HTMLElement>('[aria-label=Sidebar] [data-scroll] h2'))?.focus())

  /** The note field closed, by Save, Cancel, or Escape: the focus goes back to the words it held. */
  function closeEditor() {
    setEditing(false)
    requestAnimationFrame(() => threadRow(entry.item.id)?.focus())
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
      {fresh && (
        <div className={notes.state}>
          <p className={notes.stateLine}>
            <StatusWord state="unsent" />
          </p>
        </div>
      )}
      {/* What is asked about the note stands with the note, and what is asked about the answer stands with the answer. */}
      <TargetState board={board} entry={entry} onEdit={() => setEditing(true)} editing={editingNote} onSettled={stay} onRemove={handOff} />
      <AgentAnswer board={board} answer={answer} />
      <div className={clsx(notes.feedActions, notes.decide)}>
        <button
          type="button"
          ref={keepRef}
          className={clsx(buttons.button, buttons.small)}
          aria-describedby={describedBy}
          onClick={() => settle({ type: 'answerKept', id: entry.item.id }, KEPT)}
        >
          Keep
        </button>
        <button
          type="button"
          className={quietAction}
          aria-describedby={describedBy}
          onClick={() => settle({ type: 'itemsArchived', answers: [{ id: entry.item.id, response: answer }], now: new Date() }, DISMISSED)}
        >
          Dismiss
        </button>
        {(entry.type !== 'note' || hasPage(board, entry.item.target)) && (
          <button type="button" className={quietAction} aria-describedby={describedBy} onClick={() => replyTo(entry)}>
            Reply
          </button>
        )}
      </div>
    </li>
  )
}

/** An item that was answered and kept: settled, and still where it was. */
function KeptItem({ board, layer, entry }: { board: Board; layer: Layer; entry: UserItem }) {
  const show = useShow()
  const answer = answerFor(layer, entry.item.id)
  return (
    <li className={notes.feedItem}>
      <ThreadHead board={board} entry={entry} onShow={() => show(entry)} />
      {!saysOnlyItsName(entry) && <YouLine entry={entry} />}
      {answer && <AgentAnswer board={board} answer={answer} />}
    </li>
  )
}

/** A drawing in a list: its words if it has some, and its kind, which leads to it. One that a send leaves out, for the reason in `leftOut`, has the way to finish it. */
function MarkBlock({ board, mark, leftOut }: { board: Board; mark: Mark; leftOut?: SkipReason | undefined }) {
  const was = useAppStore((s) => s.previousBoard)
  const ui = useUiApi()
  const { choose } = usePanel()
  const { context } = useCommands()
  const selection: Selection = { type: 'mark', id: mark.id }
  /** Its page has the note field, so the panel goes there. */
  function addNote() {
    showOnMap(context(), selection)
    requestAnimationFrame(() => ui.askComposer())
  }
  return (
    <li className={notes.item} data-yours="">
      <div className={notes.note} {...spotProps(spotOf(selection))}>
        <span className={notes.who} data-from="you">
          You<span className="sr-only">: </span>
        </span>
        <div className={notes.body}>
          {mark.note !== undefined && <NoteText text={mark.note} />}
          <div className={notes.meta}>
            <button type="button" className={notes.on} onClick={() => choose(selection)}>
              {createElement(MARK_ICONS[mark.kind], { className: notes.markIcon, size: 14 })}
              {markName(mark, board, was)}
            </button>
            {leftOut !== undefined && leftOut !== 'touches-nothing' && (
              <>
                <span aria-hidden="true">·</span>
                <span>{SKIP_WORDS[leftOut]}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{shortDate(mark.createdAt)}</span>
          </div>
        </div>
      </div>
      {leftOut !== undefined && (
        <div className={notes.feedActions}>
          <button type="button" className={textAction} onClick={addNote}>
            Add a note to send
          </button>
        </div>
      )}
    </li>
  )
}

const itemBlock = (board: Board, entry: UserItem) =>
  entry.type === 'note' ? (
    <NoteBlock key={entry.item.id} note={entry.item} board={board} listed />
  ) : (
    <MarkBlock key={entry.item.id} board={board} mark={entry.item} />
  )

/** How many changes of a kind show before "Show all", so a large revision leaves the notes under it in reach. */
const CHANGES_SHOWN = 5

function Changes({ board, previous, changes, count }: { board: Board; previous: Board | undefined; changes: BoardDiff; count: number }) {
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
    <Group name="changes" title="Changes" count={count}>
      {changes.boardChanged && <p className={clsx(styles.empty, notes.changeLine)}>Title, goal or scope changed.</p>}
      {groups.map((g) =>
        g.parts.length + g.lines.length === 0 ? null : (
          <div key={g.kind} className={notes.changeKind}>
            <SubHead count={g.parts.length + g.lines.length} lead={<RevisionMark kind={g.kind} />}>
              {REVISION_WORDS[g.kind]}
            </SubHead>
            {/* A list with no markers loses its list role in some browsers; the role keeps the number of entries read. */}
            <CappedList
              limit={CHANGES_SHOWN}
              listProps={{ className: styles.rows, role: 'list' }}
              rows={[
                ...g.parts.map((id) =>
                  row(`c-${id}`, g.removed && names(was, id), { type: 'component', id }, <span className={styles.rowTitle}>{names(board, id)}</span>),
                ),
                ...g.lines.map((id) => {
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
                }),
              ]}
            />
          </div>
        ),
      )}
    </Group>
  )
}

/** Approves the round, as one step of undo that the toast offers back: the changes, and what the agent took over. */
function Approve({ board, layer, changed }: { board: Board; layer: Layer; changed: number }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const { headingRef } = usePanel()
  if (roundApproved(board, layer) || (changed === 0 && adoptedNow(board, layer).length === 0)) return null
  const approve = () => {
    headingRef.current?.focus()
    approveRound(dispatch, store)
  }
  return (
    <div>
      <button type="button" className={buttons.button} onClick={approve}>
        {changed > 0 ? `Approve ${plural(changed, 'change', 'changes')}` : 'Approve'}
      </button>
    </div>
  )
}

/**
 * The one place of the notes: what the agent answered and changed, what is not sent, what waits for the agent, and what is
 * settled, closed. A section with nothing in it is not drawn. Send stands under it (`SendFoot`).
 */
export function NotesPage() {
  const { board, layer, previous, changes } = useAppStore(
    useShallow((s) => ({ board: s.board, layer: s.layer, previous: s.previousBoard, changes: s.changes })),
  )
  const { drafts } = useDrafts()
  const found = useNoteSections()
  if (!board || !layer || !found) return null
  const { answers, adopted, done, check, unsent, withdrawn, wordless, waiting, kept, archive } = found.sections
  const fresh = new Set(found.draft.fresh)
  const reasons = new Map(found.draft.skipped.map((s) => [s.id, s.reason]))
  const unfinished = draftsOf(drafts, layer, found.sections)
  const changed = roundCounts(board, layer, changes).changes
  const nothing =
    changed + withdrawn === 0 && [answers, adopted, done, check, unsent, wordless, waiting, kept, archive, unfinished].every((list) => list.length === 0)
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading>Notes</Heading>
        {nothing && <p className={styles.summary}>No notes yet. Write one on the board or on a part, then send it from here.</p>}
      </div>
      {answers.length + adopted.length > 0 && (
        <Group name="answers" title="New answers" count={answers.length + adopted.length}>
          <ul className={notes.feed}>
            {answers.map((entry) => (
              <PendingItem key={entry.item.id} board={board} layer={layer} entry={entry} fresh={fresh.has(entry.item.id)} />
            ))}
            {adopted.map((entry) => (
              <ArchivedItem key={entry.item.id} board={board} entry={entry} />
            ))}
          </ul>
        </Group>
      )}
      {hasChanges(changes) && <Changes board={board} previous={previous} changes={changes} count={changed} />}
      <Approve board={board} layer={layer} changed={changed} />
      {check.length > 0 && (
        <Group name="check" title="To check" count={check.length}>
          <ul className={notes.list}>{check.map((item) => itemBlock(board, { type: 'note', item }))}</ul>
        </Group>
      )}
      {unsent.length + withdrawn > 0 && (
        <Group name="unsent" title="Not sent" count={unsent.length + withdrawn}>
          <ul className={notes.list}>
            {unsent.map((entry) => itemBlock(board, entry))}
            {withdrawn > 0 && <li className={notes.withdrawn}>{withdrawn} deleted since the last send.</li>}
          </ul>
        </Group>
      )}
      {wordless.length + unfinished.length > 0 && (
        <Group name="unfinished" title="Not finished" count={wordless.length + unfinished.length}>
          <ul className={notes.list}>
            {unfinished.map((draft) => (
              <DraftItem key={draft.key} board={board} layer={layer} draft={draft} />
            ))}
            {wordless.map(
              (entry) => entry.type === 'mark' && <MarkBlock key={entry.item.id} board={board} mark={entry.item} leftOut={reasons.get(entry.item.id)} />,
            )}
          </ul>
        </Group>
      )}
      {waiting.length > 0 && (
        <Group name="sent" title="Waiting for agent" count={waiting.length}>
          <ul className={notes.list}>{waiting.map((entry) => itemBlock(board, entry))}</ul>
        </Group>
      )}
      {done.length > 0 && (
        <Group name="done" title="Done" count={done.length}>
          <ul className={notes.feed}>
            {done.map((entry) => (
              <ArchivedItem key={entry.item.id} board={board} entry={entry} />
            ))}
          </ul>
        </Group>
      )}
      {kept.length + archive.length > 0 && (
        <Group name="older" title="Older" count={kept.length + archive.length} defaultOpen={false}>
          <ul className={notes.feed}>
            {kept.map((entry) => (
              <KeptItem key={entry.item.id} board={board} layer={layer} entry={entry} />
            ))}
            {archive.map((entry) => (
              <ArchivedItem key={entry.item.id} board={board} entry={entry} deletable />
            ))}
          </ul>
        </Group>
      )}
    </div>
  )
}
