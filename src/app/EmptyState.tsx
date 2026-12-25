import { useRef } from 'react'
import { normalPath } from '../workspace/normalPath'
import { AddMap } from './AddMap'
import styles from './EmptyState.module.css'
import { ExampleCards } from './ExampleCards'
import { isExampleBoard } from './examples'
import { wayFromLocalhost } from './localhost'
import { MapWall } from './MapWall'
import { OpenProblems } from './Notices'
import { useLead } from './useLead'
import { Welcome } from './Welcome'
import { useWorkspace } from './workspaceContext'

/**
 * The page with no map on it: with maps of the user's own it is a wall of them, and with none it is a welcome. Whatever there
 * is to say about the folder or the address stands first.
 */
export function EmptyState() {
  const { saved, unread, unavailable, folder, folderPath, recentFolders, listed } = useWorkspace()
  const lead = useLead()
  const title = useRef<HTMLHeadingElement>(null)
  // Until both lists are read, it is not known which page this is, so neither is drawn.
  if (!listed) return <div className={styles.page} />

  // The folder that the page is about has no board yet, and the lead says it.
  const folders = recentFolders.filter((row) => !(folder?.state === 'missing' && folderPath !== undefined && row.path === normalPath(folderPath)))
  // An example has a card of its own, which opens it with its notes. When they cannot be read, its board here is the way to save or
  // delete them. At `localhost` its own work is what is kept here.
  const boards = wayFromLocalhost() === undefined ? saved.filter((board) => !isExampleBoard(board.id) || unread.has(board.id)) : saved
  const count = folders.length + boards.length
  const maps = count > 0
  // How wide the wall is: lists of up to three maps keep the width of the welcome, and a single map is a card as wide as the wall.
  let wall: 'one' | 'few' | 'many' | undefined
  if (maps) wall = count === 1 ? 'one' : Math.max(folders.length, boards.length) > 3 ? 'many' : 'few'

  return (
    <div className={styles.page} data-wall={wall} data-problem={(folder?.state === 'open' && folder.badBoard) || undefined}>
      <div className={styles.column}>
        {/* One title for both pages, so it keeps the focus when the last card goes. */}
        <header className={styles.head}>
          <h1 ref={title} className={styles.title} id="home-title" tabIndex={-1}>
            {lead?.title ?? (maps ? 'Your maps' : 'See your project as a map.')}
          </h1>
          {unavailable && (
            <p className={styles.problem} role="status">
              This browser blocks storage here, so nothing is saved. Download a copy to keep your work.
            </p>
          )}
          {lead ? (
            <div className={styles.lead}>{lead.body}</div>
          ) : maps ? (
            <AddMap />
          ) : (
            <p className={styles.hint}>Your agent draws it. You explore it, question it, and mark it up.</p>
          )}
          <OpenProblems className={styles.notice} />
        </header>
        {maps ? (
          <>
            <MapWall folders={folders} boards={boards} title={title} under={lead !== undefined} />
            <ExampleCards small />
          </>
        ) : (
          <Welcome />
        )}
      </div>
    </div>
  )
}
