import { clsx } from 'clsx'
import { ArrowRight } from 'lucide-react'
import { createElement, useId, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import rowsCss from '../app/rows.module.css'
import type { Action } from '../app/state'
import { useAppDispatch, useAppStore, useAppStoreApi } from '../app/store'
import { useUiApi } from '../app/ui'
import { useCommands } from '../commands/context'
import { frontReviewCard, reviewRow } from '../commands/list'
import type { Board } from '../board/schema'
import type { BoardDiff } from '../layer/diff'
import { type ArchiveEntry, type UserItem, type Layer, type Note, type Reconnect } from '../layer/model'
import { revisionSummary, summaryLine } from '../layer/revisionSummary'
import { noteStatus } from '../layer/status'
import { adoptedNow, hasChanges, pendingAnswers, reviewCounts, reviewGroups, sameSelection, selectionOf } from '../notes/review'
import { deletedToast } from '../notes/undoToast'
import { StatusGlyph } from '../status/StatusGlyph'
import { answerFor } from './answers'
import { Group, SubHead } from './bits'
import { itemIcon } from './itemGlyph'
import { markTitle } from '../layer/markWords'
import { partName } from './names'
import { AgentAnswer, NoteBlock, NoteEditor, StatusLine } from './notes'
import notes from './notes.module.css'
import { usePanel } from './panelContext'
import { spotOf, spotProps } from './spotlight'
import styles from './view.module.css'

/** The words of the user's item. */
function itemWords(board: Board, previous: Board | undefined, entry: UserItem): string {
  switch (entry.type) {
    case 'note':
      return entry.item.text
    case 'mark':
      return markTitle(entry.item)
    case 'reconnect':
      return (
        (board.relationships.find((r) => r.id === entry.item.relationshipId) ?? previous?.relationships.find((r) => r.id === entry.item.relationshipId))
          ?.label ?? entry.item.relationshipId
      )
  }
}

/**
 * The user's words, as the first line of a card: the sky glyph of their kind on edge A, the words one lead in and to
 * the right edge, and a press shows the item on the map. The glyph tells the user's words from the agent's answer by
 * shape and place, not by color alone (see docs/adr/0007-design-tokens-and-no-color-only-meaning.md).
 */
function ItemRow({
  board,
  previous,
  entry,
  live = true,
  reviewId,
  titleId,
  wrap = reviewId !== undefined,
}: {
  board: Board
  previous: Board | undefined
  entry: UserItem
  live?: boolean
  reviewId?: string
  titleId?: string
  /** The whole of the words shows, over as many lines as it takes, not one line ending in an ellipsis. */
  wrap?: boolean
}) {
  const { choose } = usePanel()
  const glyph = createElement(itemIcon(entry), { className: clsx(rowsCss.icon, notes.yoursGlyph), size: 14, strokeWidth: 1.5, 'aria-hidden': true })
  const content = (
    <>
      {glyph}
      <span className={styles.rowMain}>
        {/* A card that waits for a decision shows the whole of what the user wrote. */}
        <span id={titleId} className={clsx(styles.rowTitle, wrap && styles.wraps)}>
          {itemWords(board, previous, entry)}
        </span>
      </span>
    </>
  )
  if (!live) return <p className={clsx(rowsCss.row, rowsCss.sm, styles.multiRow, styles.staticRow)}>{content}</p>
  return (
    <button
      type="button"
      className={clsx(rowsCss.row, rowsCss.sm, styles.multiRow)}
      data-review-item={reviewId}
      onClick={() => choose(selectionOf(entry))}
      {...spotProps(spotOf(selectionOf(entry)))}
    >
      {content}
    </button>
  )
}

/**
 * A moved connection, before and after: where the agent drew it, where the user asked for it, and whether this revision
 * has a connection between the parts the user asked for.
 */
function ReconnectOutcome({ board, previous, reconnect }: { board: Board; previous: Board | undefined; reconnect: Reconnect }) {
  const was = previous?.relationships.find((r) => r.id === reconnect.relationshipId) ?? board.relationships.find((r) => r.id === reconnect.relationshipId)
  if (!was) return null
  const name = (id: string) => partName(board, id) ?? (previous && partName(previous, id)) ?? id
  const from = reconnect.from ?? was.from
  const to = reconnect.to ?? was.to
  const landed = board.relationships.some((r) => r.from === from && r.to === to)
  return (
    <div className={notes.state}>
      <p className={notes.route}>
        <s>
          {name(was.from)} to {name(was.to)}
        </s>
        <ArrowRight className={styles.inlineArrow} size={12} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only"> asked for </span>
        {name(from)} to {name(to)}
      </p>
      <p className={notes.stateLine} data-plain={!landed || undefined}>
        {landed && <StatusGlyph state="adopted" withWord />}
        <span>{landed ? `On the board in revision ${board.revision}.` : 'Not on the board.'}</span>
      </p>
    </div>
  )
}

/** The quiet text actions under a card: Restore and Delete, Keep, Dismiss, and Reply. */
const textAction = clsx(buttons.button, buttons.link, buttons.small, notes.textAction)

/** An item that left the map, with the answer it left with, and the way back. */
function ArchivedItem({ board, previous, entry, deletable = false }: { board: Board; previous: Board | undefined; entry: ArchiveEntry; deletable?: boolean }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const item = { type: entry.type, item: entry.item } as UserItem
  return (
    <li className={notes.feedItem}>
      <ItemRow board={board} previous={previous} entry={item} live={false} />
      {entry.type === 'reconnect' && <ReconnectOutcome board={board} previous={previous} reconnect={entry.item} />}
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
function PendingItem({ board, previous, layer, entry }: { board: Board; previous: Board | undefined; layer: Layer; entry: UserItem }) {
  const dispatch = useAppDispatch()
  const store = useAppStoreApi()
  const ui = useUiApi()
  const { context } = useCommands()
  const titleId = useId()
  const keepRef = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(false)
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
      // Without a card left, the heading of the list, or the Review tab once the list is gone.
      requestAnimationFrame(() =>
        (
          (next && reviewRow(next.item.id)) ??
          document.querySelector<HTMLElement>('[aria-label=Answers] [aria-expanded]') ??
          document.querySelector<HTMLElement>('[aria-label=Sidebar] [aria-selected=true]')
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

  /** Still true or Attach to took the card's state line away, with the focus in it: the focus stays in the card, on Keep. */
  const stay = () => requestAnimationFrame(() => keepRef.current?.focus())

  /** The note field closed, by Save, Cancel, or Escape: the focus goes back to the words it held. */
  function closeEditor() {
    setEditing(false)
    requestAnimationFrame(() => reviewRow(entry.item.id)?.focus())
  }

  function reply() {
    const selection = selectionOf(entry)
    dispatch({ type: 'select', selection })
    ui.setTab('details')
    // The view of the item comes up first; then the note field on it opens empty, as a question when it follows one up.
    // The Composer is not mounted while Review is in front, so no words of an earlier draft are in it to keep.
    if (entry.type === 'note' || entry.type === 'reconnect')
      requestAnimationFrame(() => ui.askComposer(entry.type === 'note' ? { kind: entry.item.kind } : undefined))
  }

  return (
    <li className={notes.feedItem}>
      {editingNote ? (
        <NoteEditor note={entry.item} onClose={closeEditor} />
      ) : (
        <ItemRow board={board} previous={previous} entry={entry} reviewId={entry.item.id} titleId={titleId} />
      )}
      {entry.type === 'reconnect' && <ReconnectOutcome board={board} previous={previous} reconnect={entry.item} />}
      <AgentAnswer board={board} answer={answer} />
      <TargetState board={board} entry={entry} onEdit={() => setEditing(true)} editing={editingNote} onSettled={stay} onRemove={handOff} />
      <div className={notes.feedActions}>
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

function Answers({ board, previous, layer }: { board: Board; previous: Board | undefined; layer: Layer }) {
  const pending = pendingAnswers(layer)
  const adopted = adoptedNow(board, layer)
  if (pending.length + adopted.length === 0) return null
  return (
    <Group name="answers" title="Answers" count={pending.length + adopted.length}>
      <ul className={notes.feed}>
        {pending.map((entry) => (
          <PendingItem key={entry.item.id} board={board} previous={previous} layer={layer} entry={entry} />
        ))}
        {adopted.map((entry) => (
          <ArchivedItem key={entry.item.id} board={board} previous={previous} entry={entry} />
        ))}
      </ul>
    </Group>
  )
}

/** Everything archived before this revision's answers: dismissed items and earlier adoptions. Closed, and restorable. */
function Archive({ board, previous, layer }: { board: Board; previous: Board | undefined; layer: Layer }) {
  const now = new Set(adoptedNow(board, layer))
  const older = layer.archive.filter((e) => !now.has(e)).reverse()
  if (older.length === 0) return null
  return (
    <Group name="archive" title="Archive" count={older.length} defaultOpen={false}>
      <ul className={notes.feed}>
        {older.map((entry) => (
          <ArchivedItem key={entry.item.id} board={board} previous={previous} entry={entry} deletable />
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
                    <span className={clsx(rowsCss.row, rowsCss.sm, styles.staticRow, styles.gone)}>{names(was, id)}</span>
                  ) : (
                    <button
                      type="button"
                      className={clsx(rowsCss.row, rowsCss.sm)}
                      onClick={() => choose({ type: 'component', id })}
                      {...spotProps({ parts: [id] })}
                    >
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
                      <span className={clsx(rowsCss.row, rowsCss.sm, styles.staticRow, styles.gone)}>{line(was, id)}</span>
                    ) : (
                      <button
                        type="button"
                        className={clsx(rowsCss.row, rowsCss.sm, styles.multiRow)}
                        onClick={() => choose({ type: 'relationship', id })}
                        {...spotProps({ edges: [id] })}
                      >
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
  if (!board || !layer) return null
  const { outdated, needsRelinking } = reviewGroups(board, layer)
  // The same sentence as the banner. Once the changes are marked seen, only the answers are left to count.
  const line = summaryLine(revisionSummary(hasChanges(changes) ? previous : undefined, board, layer.sent)) ?? `Revision ${board.revision} is open.`
  return (
    <div className={styles.view}>
      <p className={styles.summary}>{line}</p>
      <Answers board={board} previous={previous} layer={layer} />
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
      <Archive board={board} previous={previous} layer={layer} />
    </div>
  )
}

/** The pinned end of the review: how many items need a decision, and the one action that marks the changes as seen. */
export function ReviewFooter() {
  const dispatch = useAppDispatch()
  const { board, layer, changes } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer, changes: s.changes })))
  if (!hasChanges(changes)) return null
  const { decisions } = reviewCounts(board, layer, changes)
  return (
    <div className={notes.footer}>
      {decisions > 0 && <span className={notes.footerText}>{decisions} to review</span>}
      <button
        type="button"
        className={clsx(buttons.button, buttons.primary, buttons.small, notes.footerAction)}
        onClick={() => dispatch({ type: 'changesDismissed' })}
      >
        Mark changes seen
      </button>
    </div>
  )
}
