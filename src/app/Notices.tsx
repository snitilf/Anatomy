import { clsx } from 'clsx'
import { Info, WarningCircle } from '../icons/icons'
import { CopyForAgent } from './CopyForAgent'
import { leaveNotice } from './noticeFocus'
import { problemCount, problemsForAgent } from './problemsText'
import { useAppDispatch, useAppStore } from './store'
import buttons from './buttons.module.css'
import styles from './Notices.module.css'

/** A file name that breaks after a slash, so a path splits between its folders before it splits inside a word. */
function breakAfterSlashes(name: string) {
  return name.split('/').flatMap((part, i, all) => (i < all.length - 1 ? [part, '/', <wbr key={i} />] : [part]))
}

/**
 * The file that did not open and all its problems. Over a board that is open it floats with the other notices. With no board open
 * the page is about this file, so the page shows it in its own flow, where it covers nothing.
 */
export function OpenProblems({ className }: { className?: string | undefined }) {
  const openErrors = useAppStore((s) => s.openErrors)
  const dispatch = useAppDispatch()
  if (!openErrors) return null
  const problems = problemCount(openErrors.errors, openErrors.omitted)
  return (
    <section className={clsx(styles.panel, styles.error, className)} role="alert" aria-labelledby="open-error-title" data-notice="">
      <div className={styles.top}>
        <div className={styles.head}>
          <WarningCircle className={styles.icon} size={14} />
          <h2 className={styles.title} id="open-error-title">
            <span className={styles.file}>{breakAfterSlashes(openErrors.fileName)}</span> was not opened
          </h2>
          <span className={styles.count}>
            {problems} {problems === 1 ? 'problem' : 'problems'}
          </span>
          <button
            type="button"
            className={clsx(buttons.button, buttons.quiet)}
            onClick={(event) => {
              leaveNotice(event.currentTarget)
              dispatch({ type: 'dismissErrors' })
            }}
          >
            Dismiss
          </button>
        </div>
        <div className={styles.actions}>
          <CopyForAgent text={(folder) => problemsForAgent({ ...openErrors, folder })} />
        </div>
      </div>
      <ul className={styles.list}>
        {openErrors.errors.map((e, i) => (
          <li key={i} className={styles.problem}>
            {e.path !== '' && <code className={styles.path}>{e.path}</code>}
            <span>{e.message}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The notices that float at the top. `problems` is false where the page shows the file that did not open. */
export function Notices({ problems = true }: { problems?: boolean }) {
  const warnings = useAppStore((s) => s.warnings)
  const dispatch = useAppDispatch()
  return (
    <>
      {problems && <OpenProblems />}
      {warnings.length > 0 && (
        <section className={clsx(styles.panel, styles.warning)} role="status" aria-label="Notice" data-notice="">
          <div className={styles.head}>
            <Info className={styles.icon} size={14} />
            <ul className={styles.list}>
              {warnings.map((w, i) => (
                <li key={i} className={clsx(styles.problem, w.action && styles.offer)}>
                  <span>{w.message}</span>
                  {w.action && (
                    <button
                      type="button"
                      className={clsx(buttons.button, buttons.primary, buttons.small)}
                      onClick={(event) => {
                        leaveNotice(event.currentTarget)
                        w.action?.run()
                      }}
                    >
                      {w.action.label}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet)}
              onClick={(event) => {
                leaveNotice(event.currentTarget)
                for (const w of warnings) w.action?.dismissed?.()
                dispatch({ type: 'dismissWarnings' })
              }}
            >
              Dismiss
            </button>
          </div>
        </section>
      )}
    </>
  )
}
