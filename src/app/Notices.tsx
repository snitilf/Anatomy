import { clsx } from 'clsx'
import { CircleAlert, Copy, Info } from 'lucide-react'
import { toast } from './toast'
import { useShallow } from 'zustand/react/shallow'
import { copyText } from './clipboard'
import { focusInstead } from './drawerFocus'
import { problemsForAgent } from './problemsText'
import { useAppDispatch, useAppStore } from './store'
import buttons from './buttons.module.css'
import styles from './Notices.module.css'
import { useWorkspace } from './workspaceContext'

/** A file name that breaks after a slash, so a path splits between its folders before it splits inside a word. */
function breakAfterSlashes(name: string) {
  return name.split('/').flatMap((part, i, all) => (i < all.length - 1 ? [part, '/', <wbr key={i} />] : [part]))
}

export function Notices() {
  const { openErrors, warnings } = useAppStore(useShallow((s) => ({ openErrors: s.openErrors, warnings: s.warnings })))
  const dispatch = useAppDispatch()
  const { folder } = useWorkspace()
  // The line that counts the problems left out is not a problem. The total adds them when the check knows how many.
  const problems = openErrors ? openErrors.errors.filter((e) => e.code !== 'more-problems').length + (openErrors.omitted ?? 0) : 0
  const copyProblems = () => {
    if (!openErrors) return
    // The copy runs first, inside the click, where the browser still allows it.
    const text = problemsForAgent({
      fileName: openErrors.fileName,
      errors: openErrors.errors,
      omitted: openErrors.omitted,
      folder: folder?.state === 'open' ? folder.name : undefined,
    })
    void copyText(text).then((ok) => (ok ? toast('Problems copied') : toast.error('Could not copy the problems')))
  }
  return (
    <>
      {openErrors && (
        <section className={clsx(styles.panel, styles.error)} role="alert" aria-labelledby="open-error-title" data-notice="">
          <div className={styles.top}>
            <div className={styles.head}>
              <CircleAlert className={styles.icon} size={14} strokeWidth={1.5} aria-hidden="true" />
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
                  focusInstead({ notice: event.currentTarget.closest('[data-notice]') })
                  dispatch({ type: 'dismissErrors' })
                }}
              >
                Dismiss
              </button>
            </div>
            <div className={styles.actions}>
              <button type="button" className={clsx(buttons.button, buttons.small)} onClick={copyProblems}>
                <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
                Copy problems for your agent
              </button>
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
      )}
      {warnings.length > 0 && (
        <section className={clsx(styles.panel, styles.warning)} role="status" aria-label="Notice" data-notice="">
          <div className={styles.head}>
            <Info className={styles.icon} size={14} strokeWidth={1.5} aria-hidden="true" />
            <ul className={styles.list}>
              {warnings.map((w, i) => (
                <li key={i} className={clsx(styles.problem, w.action && styles.offer)}>
                  <span>{w.message}</span>
                  {w.action && (
                    <button
                      type="button"
                      className={clsx(buttons.button, buttons.primary, buttons.small)}
                      onClick={(event) => {
                        focusInstead({ notice: event.currentTarget.closest('[data-notice]') })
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
                focusInstead({ notice: event.currentTarget.closest('[data-notice]') })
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
