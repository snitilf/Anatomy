import clsx from 'clsx'
import { CircleAlert } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAppStore } from './store'
import buttons from './buttons.module.css'
import type { StorageError } from '../workspace/db'
import { storageProblem, useWorkspace } from './workspaceContext'
import banner from './RevisionBanner.module.css'
import styles from './SaveStatus.module.css'
import { usePhone } from './usePhone'

/** A write shorter than this never says "Saving". A save is not news until it is slow or has failed. */
const SLOW_MS = 1000

/**
 * The failed save, with a way out. In the top bar it is one short line. On a phone the bar has no room for it, so it is a strip
 * in the notices, the same strip as a board file that could not be opened, with the reason in words. It has no Dismiss: it stays
 * while the work is not saved.
 */
export function SaveAlert({ place, onRecovered }: { place: 'bar' | 'notices'; onRecovered?: (() => void) | undefined }) {
  const hasBoard = useAppStore((s) => s.board !== undefined)
  const { save } = useWorkspace()
  if (!hasBoard || save.kind !== 'error') return null
  return <FailedSave place={place} error={save.error} onRecovered={onRecovered} />
}

/** It exists only while the save is failing, so its unmount is the recovery. */
function FailedSave({ place, error, onRecovered }: { place: 'bar' | 'notices'; error: StorageError; onRecovered?: (() => void) | undefined }) {
  const { retrySave, exportNow } = useWorkspace()
  const root = useRef<HTMLDivElement>(null)
  const recovered = useRef(onRecovered)
  useLayoutEffect(() => {
    recovered.current = onRecovered
  })
  // When the alert goes, focus that was on one of its buttons would fall to the page. The caller says where it goes instead.
  useLayoutEffect(
    () => () => {
      if (!root.current?.contains(document.activeElement)) return
      queueMicrotask(() => recovered.current?.())
    },
    [],
  )
  const retry = error.kind !== 'unavailable' && (
    <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small)} onClick={retrySave}>
      Try again
    </button>
  )
  const download = (
    <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small)} onClick={exportNow}>
      Download a copy
    </button>
  )
  if (place === 'notices') {
    return (
      <div ref={root} className={clsx(banner.banner, styles.notice)} role="alert">
        <CircleAlert className={clsx(banner.icon, styles.noticeIcon)} size={16} strokeWidth={1.5} aria-hidden="true" />
        <p className={clsx(banner.text, banner.line)}>
          <span className={styles.lead}>Not saved.</span> {storageProblem(error)}.
        </p>
        <div className={banner.actions}>
          {retry}
          {download}
        </div>
      </div>
    )
  }
  return (
    <div ref={root} className={styles.failed} role="alert">
      <span className={styles.text}>
        Not saved
        <span className="sr-only">. {storageProblem(error)}.</span>
      </span>
      {retry}
      {download}
    </div>
  )
}

/** Says nothing while the work is saved. It speaks for a slow save and for a failed one, with a way out. */
export function SaveStatus() {
  const hasBoard = useAppStore((s) => s.board !== undefined)
  const { save } = useWorkspace()
  const phone = usePhone()
  const saving = save.kind === 'saving'
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!saving) return
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS)
    return () => {
      window.clearTimeout(timer)
      setSlow(false)
    }
  }, [saving])

  if (!hasBoard || save.kind === 'none') return null
  // On a phone the Shell shows the failed save in the notices, so the page never holds two of them.
  if (save.kind === 'error' && !phone) return <SaveAlert place="bar" />
  // One live region that stays mounted, so a screen reader hears the text arrive. It is empty, and takes no room, until a save is slow.
  return (
    <p className={styles.line} role="status" data-save-state={save.kind}>
      {saving && slow ? 'Saving' : ''}
    </p>
  )
}
