import { ViewportPortal, useStore } from '@xyflow/react'
import { useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { useKeepTheirs, useWhenLost } from '../app/otherWindow'
import { CARD_SIZE } from '../layout/cards'
import type { Size } from '../layout/geometry'
import { LAYER_LIMITS, type Mark, type Proposal } from '../layer/model'
import cards from '../canvas/CardNode.module.css'
import { YoursEdge } from '../canvas/YoursEdge'
import { STICKY_SIZE } from './sizes'
import type { Editing } from './tools'
import styles from './Editor.module.css'

/** Room added to the measured width of text, so rounding never wraps its last word. */
const TEXT_SLACK = 2

/** A key that an input method is still composing: Enter confirms the candidate and Escape cancels it, so neither is the editor's. */
const composing = (event: KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229

export interface Typed {
  text: string
  label: string
  summary: string
  /** The size the words took, for text. */
  size?: Size
}

/** What an editor opened with. Nothing for a new text, sticky note or part. */
export type Start = Partial<Pick<Typed, 'text' | 'label' | 'summary'>> & { item?: Mark | Proposal }

/**
 * Types on the map, in place: a text, a sticky note, or a part. It sits in board coordinates, so it zooms with the map.
 * Leaving it, Escape, or Cmd or Ctrl and Enter, hands back what was typed. The caller decides whether it is kept.
 * An editor whose item another window deleted hands back what was typed too. `keepTheirs` is that of `useKeepTheirs`.
 */
export function Editor({
  editing,
  initial,
  size,
  onDone,
}: {
  editing: Editing
  initial: Start
  size?: Size | undefined
  onDone: (typed: Typed, start: Start, keepTheirs: ReturnType<typeof useKeepTheirs>) => void
}) {
  const [start] = useState(initial)
  const [text, setText] = useState(initial.text ?? '')
  const [label, setLabel] = useState(initial.label ?? '')
  const [summary, setSummary] = useState(initial.summary ?? '')
  const root = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLTextAreaElement & HTMLInputElement>(null)
  const done = useRef(false)
  // A new part is typed at the size of the interface, never smaller: far out, the editor grows about its middle and the saved card settles back.
  const zoom = useStore((s) => s.transform[2])
  const grow = editing.kind === 'part' ? Math.max(1, 1 / zoom) : 1

  useLayoutEffect(() => {
    const el = first.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.select()
  }, [])

  const keepTheirs = useKeepTheirs()
  const finish = () => {
    if (done.current) return
    done.current = true
    const el = first.current
    const size = editing.kind === 'text' && el ? { size: { width: Math.ceil(el.offsetWidth) + TEXT_SLACK, height: Math.ceil(el.offsetHeight) } } : {}
    onDone({ text: text.trim(), label: label.trim(), summary: summary.trim(), ...size }, start, keepTheirs)
  }
  useWhenLost(editing.id, finish)
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (root.current?.contains(event.relatedTarget as Node | null)) return
    finish()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys typed here are the field's own. None of them reach the map or the commands.
    event.stopPropagation()
    if (composing(event)) return
    // The editor opens with its words selected. On a Mac, some browsers scroll on Home and End and leave the selection, so the
    // next key would replace every word. The selection ends first, and the browser then does what it does for the key.
    const field = event.target
    const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
    if ((event.key === 'Home' || event.key === 'End') && plain && (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) {
      const { selectionStart: from, selectionEnd: to } = field
      if (from !== null && to !== null && from !== to) {
        const at = event.key === 'End' ? to : from
        field.setSelectionRange(at, at)
      }
    }
    if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
      event.preventDefault()
      finish()
    }
  }

  const box = size ?? (editing.kind === 'sticky' ? STICKY_SIZE : editing.kind === 'part' ? CARD_SIZE : undefined)
  return (
    <ViewportPortal>
      <div
        ref={root}
        className={`${styles.editor} nopan nodrag nowheel`}
        data-kind={editing.kind}
        style={{
          transform: `translate(${editing.x}px, ${editing.y}px)${grow > 1 ? ` scale(${grow})` : ''}`,
          ...(box ? { width: box.width, height: box.height } : {}),
        }}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {editing.kind === 'part' ? (
          <>
            {/* The empty margin of the card is part of the field: a click there keeps the focus instead of adding the part. */}
            <div
              className={cards.card}
              data-yours=""
              onMouseDown={(e) => {
                if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault()
              }}
            >
              <input
                ref={first}
                className={styles.label}
                name="part-name"
                aria-label="Part name"
                placeholder="Part name"
                value={label}
                maxLength={LAYER_LIMITS.partLabel}
                onChange={(e) => setLabel(e.target.value)}
                onKeyDown={(e) => {
                  // Enter adds the part, as Cmd or Ctrl and Enter does. Shift and Enter does nothing. Tab moves on to what it does.
                  if (e.key === 'Enter' && !composing(e)) {
                    e.preventDefault()
                    if (!e.shiftKey) finish()
                  }
                }}
              />
              <textarea
                className={styles.summary}
                name="part-summary"
                aria-label="What it does"
                placeholder="What it does"
                rows={2}
                value={summary}
                maxLength={LAYER_LIMITS.partSummary}
                onChange={(e) => setSummary(e.target.value)}
                onKeyDown={(e) => {
                  // Enter adds the part here too. Shift and Enter starts a new line.
                  if (e.key === 'Enter' && !e.shiftKey && !composing(e)) {
                    e.preventDefault()
                    finish()
                  }
                }}
              />
            </div>
            <YoursEdge selected />
          </>
        ) : (
          <textarea
            ref={first}
            className={editing.kind === 'text' ? styles.text : styles.sticky}
            name="mark-text"
            aria-label={editing.kind === 'text' ? 'Text' : 'Sticky note'}
            placeholder={editing.kind === 'text' ? 'Text' : undefined}
            value={text}
            maxLength={LAYER_LIMITS.markText}
            rows={1}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </div>
    </ViewportPortal>
  )
}
