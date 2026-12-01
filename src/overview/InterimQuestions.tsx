import { clsx } from 'clsx'
import { useState } from 'react'
import buttons from '../app/buttons.module.css'
import { ITEM_LABEL } from '../app/labels'
import type { OverviewActions } from './actions'
import { overviewMemory } from './memory'
import { scopeSlice, type QuestionGroup } from './model'
import styles from './Overview.module.css'

/** How many open items of one kind show before the rest are folded away. */
const QUESTIONS_SHOWN = 5

/**
 * The open questions as the page listed them before the tabs. Interim: redesign task O3 replaces it with a table that
 * has no limit, and deletes this file.
 */
export function InterimQuestions({ groups, boardId, actions }: { groups: readonly QuestionGroup[]; boardId: string; actions: OverviewActions }) {
  const memory = overviewMemory(boardId)
  const [, redraw] = useState(0)
  const total = groups.reduce((n, g) => n + g.rows.length, 0)
  if (total === 0) return <p className={styles.empty}>No open questions.</p>
  return (
    <section className={styles.section} aria-label="Open questions" data-section="questions">
      <div className={styles.subgroups}>
        {groups.map(({ kind, rows }) => {
          const key = `questions:${kind}`
          const open = memory.expanded.has(key)
          const shown = scopeSlice(rows, QUESTIONS_SHOWN, open)
          return (
            <div key={kind}>
              <h3 className={styles.sub}>{ITEM_LABEL[kind]}s</h3>
              <ul className={styles.bullets} role="list">
                {shown.items.map(({ id, text, about }) => (
                  <li key={id}>
                    <span dir="auto">{text}</span>
                    {about && (
                      <button
                        type="button"
                        className={clsx(buttons.button, buttons.link, buttons.small, styles.about)}
                        data-row={`question:${id}`}
                        aria-label={
                          about.selection.type === 'relationship' ? `Show the connection from ${about.label} on the map` : `Show ${about.label} on the map`
                        }
                        onMouseEnter={(e) => {
                          const name = e.currentTarget.firstElementChild
                          if (name && name.scrollWidth > name.clientWidth) e.currentTarget.title = about.label
                        }}
                        onClick={() => actions.openOnMap(about.selection, `question:${id}`)}
                      >
                        <span className={styles.aboutLabel} dir="auto">
                          {about.label}
                        </span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {shown.moreLabel && (
                <button
                  type="button"
                  className={clsx(buttons.button, buttons.link, buttons.small, styles.more)}
                  aria-expanded={open}
                  onClick={() => {
                    if (open) memory.expanded.delete(key)
                    else memory.expanded.add(key)
                    redraw((n) => n + 1)
                  }}
                >
                  {shown.moreLabel}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
