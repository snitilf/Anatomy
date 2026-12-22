import { clsx } from 'clsx'
import type { ReactNode } from 'react'
import { bridgeToken } from '../workspace/bridge'
import { CommandField } from './CommandField'
import styles from './EmptyState.module.css'
import { useWorkspace } from './workspaceContext'

interface Step {
  title: string
  body: ReactNode
}

/** How to map your own project: run the command, copy the prompt, give it to your agent. */
export function Steps() {
  const { stopped } = useWorkspace()
  const path = <code className={styles.path}>anatomy</code>
  const board = 'If it already has a board, the map opens right away.'
  let run: ReactNode = (
    <>
      <span>In the project folder. {board}</span>
      <CommandField />
    </>
  )
  // A page with no bridge, or whose server stopped, offers no command to copy as if it worked from here.
  if (bridgeToken() === undefined)
    run = (
      <span>
        Install Anatomy on your computer, then run {path} in the project folder. {board}
      </span>
    )
  else if (stopped) run = <span>In the project folder. {board}</span>
  const steps: readonly Step[] = [
    { title: 'Run anatomy', body: run },
    {
      title: 'Copy the prompt',
      body: (
        <span>
          Click Copy prompt. It also adds the agent files to <code className={styles.path}>.anatomy/</code>.
        </span>
      ),
    },
    {
      title: 'Give it to your agent',
      body: (
        <span>
          It writes <code className={styles.path}>.anatomy/board.json</code>, and the map opens here.
        </span>
      ),
    },
  ]
  return (
    <section className={clsx(styles.section, styles.parted)} aria-labelledby="steps-title">
      <h2 className={styles.sectionTitle} id="steps-title">
        Map your own project
      </h2>
      <ol className={styles.stepList} data-testid="start-steps">
        {steps.map((step, i) => (
          <li key={step.title} className={styles.step}>
            <span aria-hidden="true">{i + 1}</span>
            <div>
              <span>{step.title}</span>
              {step.body}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
