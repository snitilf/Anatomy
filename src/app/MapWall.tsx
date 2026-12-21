import { clsx } from 'clsx'
import { useRef, type RefObject } from 'react'
import type { BoardSummary } from '../workspace/db'
import { plain } from '../workspace/plain'
import { AddMap } from './AddMap'
import buttons from './buttons.module.css'
import styles from './EmptyState.module.css'
import { MapCard } from './MapCard'
import card from './MapCard.module.css'
import { openedAgo } from './openedAgo'
import { recentMeta } from './recent'
import { useMapPreviews } from './useMapPreviews'
import { useWorkspace, type RecentRow } from './workspaceContext'

interface MapWallProps {
  /** The folders that are cards. */
  folders: readonly RecentRow[]
  /** The boards of this browser that are cards. */
  boards: readonly BoardSummary[]
  /** The title of the page, which takes the focus when no card is left to take it. */
  title: RefObject<HTMLHeadingElement | null>
  /** Something else is the title of the page, so the wall has its own, with the same look. */
  under: boolean
}

/** Every map of the user, newest first: the folders, then the boards that only this browser keeps. */
export function MapWall({ folders, boards, title, under }: MapWallProps) {
  const { openRecent, forgetRecent, openSaved, downloadSaved, askDelete } = useWorkspace()
  const { previews, Drawing } = useMapPreviews(boards)
  const wall = useRef<HTMLDivElement>(null)

  /** The focus goes on to the next card before this one goes, and to the title when there is none after it. */
  const remove = (key: string, from: HTMLElement) => {
    const cards = [...(wall.current?.querySelectorAll('[data-card]') ?? [])]
    const next = cards[cards.indexOf(from) + 1]?.querySelector('button')
    ;(next ?? title.current)?.focus()
    forgetRecent(key)
  }

  return (
    <div ref={wall} className={styles.wall}>
      {under && (
        <div className={styles.head}>
          <h2 className={styles.title} id="maps-title">
            Your maps
          </h2>
          <AddMap />
        </div>
      )}
      {folders.length > 0 && (
        <section className={styles.section} aria-labelledby={under ? 'maps-title' : 'home-title'}>
          <ul className={styles.grid}>
            {folders.map((row) => (
              <MapCard
                key={row.key}
                name={plain(row.name)}
                path={row.path}
                preview={previews.get(row.key)}
                Drawing={Drawing}
                last={openedAgo(row.openedAt)}
                lost={row.gone ? 'gone' : row.unreadable ? 'unreadable' : undefined}
                onOpen={() => openRecent(row.key)}
                onRemove={(from) => remove(row.key, from)}
              />
            ))}
          </ul>
        </section>
      )}
      {boards.length > 0 && (
        <section className={styles.section} aria-labelledby="kept-title">
          <h2 className={styles.sectionTitle} id="kept-title">
            Kept in this browser
          </h2>
          <ul className={styles.grid}>
            {boards.map((board) => (
              <MapCard
                key={board.id}
                name={board.title}
                preview={previews.get(`saved:${board.id}`)}
                Drawing={Drawing}
                last={recentMeta(board)}
                onOpen={() => openSaved(board.id)}
                actions={
                  <>
                    <button
                      type="button"
                      className={clsx(buttons.button, buttons.quiet, buttons.small)}
                      aria-label={`Download ${board.title}`}
                      onClick={() => downloadSaved(board.id)}
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      className={clsx(buttons.button, buttons.quiet, buttons.small, card.delete)}
                      aria-label={`Delete ${board.title}`}
                      onClick={() => askDelete(board)}
                    >
                      Delete
                    </button>
                  </>
                }
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
