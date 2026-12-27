import { clsx } from 'clsx'
import type { ReactNode } from 'react'
import { useCommand, useCommands } from '../commands/context'
import { GONE_HINT, lostMessage, UNREADABLE_HINT } from '../workspace/recent'
import buttons from './buttons.module.css'
import styles from './EmptyState.module.css'
import { useCopied } from './useCopied'
import { wayFromLocalhost } from './localhost'
import { useAppStore } from './store'
import { WatchBadge } from './WatchBadge'
import { useWorkspace } from './workspaceContext'

/** A title that says what is the matter, and what stands under it. */
interface Lead {
  title: string
  body: ReactNode
}

/**
 * What the start screen says first when there is something to say about its folder or its address, and undefined when there is
 * not. A project is opened by the `anatomy` command and never from here.
 */
export function useLead(): Lead | undefined {
  const { folder } = useWorkspace()
  const onward = wayFromLocalhost()
  // The button asks the shell itself, so it knows whether the prompt was copied.
  const { context } = useCommands()
  const { icon, copied } = useCopied()
  const copyPrompt = () =>
    void context()
      .shell.copyPrompt()
      .then((ok) => ok && copied())
  const howTo = useCommand('howto')
  const problems = useAppStore((s) => s.openErrors !== undefined)
  const primary = clsx(buttons.button, buttons.primary, buttons.large)
  const secondary = clsx(buttons.button, buttons.large)

  if (folder?.state === 'missing') {
    return {
      title: `${folder.name} has no board yet.`,
      body: (
        <>
          <p className={styles.hint}>Copy the prompt for your agent. The map opens here when it writes the board.</p>
          <WatchBadge className={styles.watching} />
          <div className={styles.actions}>
            <button type="button" className={primary} onClick={copyPrompt}>
              {icon}
              Copy prompt
            </button>
            <button type="button" className={secondary} onClick={howTo.run}>
              How to make a board
            </button>
          </div>
        </>
      ),
    }
  }
  if (folder?.state === 'gone') {
    return {
      title: lostMessage(folder.path, folder.unreadable),
      body: <p className={styles.hint}>{folder.unreadable ? UNREADABLE_HINT : GONE_HINT}</p>,
    }
  }
  if (!folder && onward !== undefined) {
    return {
      title: 'The address localhost keeps its own work.',
      body: (
        <>
          <p className={styles.hint}>Open or download it under Kept in this browser. Your projects open at 127.0.0.1.</p>
          <div className={styles.actions}>
            <a className={primary} href={onward}>
              Go to 127.0.0.1
            </a>
          </div>
        </>
      ),
    }
  }
  // The notice under this says why the board cannot be read. The folder is still watched, so a fixed board opens on its own.
  // A folder that is open can also have no map on the page because the user went to the start screen: that needs no words.
  if (folder?.state === 'open' && folder.badBoard) {
    return {
      title: `The board of ${folder.name} cannot be read.`,
      body: (
        <>
          <p className={styles.hint}>{problems && 'Copy the problems for your agent. '}The map opens here when the file is fixed.</p>
          <WatchBadge className={styles.watching} />
        </>
      ),
    }
  }
  return undefined
}
