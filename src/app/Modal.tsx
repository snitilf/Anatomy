import { useEffect, useId, useRef, type ReactNode } from 'react'
import { loadedBoardCode } from './boardCode'
import { keepTab } from './dialogFocus'
import styles from './Modal.module.css'

/**
 * A native dialog that opens on mount. Escape and the backdrop-free close both call `onCancel`.
 * React removes the dialog from the page before it closes, so the browser cannot give focus back: the element that had it goes back to it here.
 */
export function Modal({ title, onCancel, children }: { title: string; onCancel: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const el = dialog.current
    if (!el || el.open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    if (typeof el.showModal === 'function') el.showModal()
    else el.setAttribute('open', '')
    return () => {
      if (el.open) {
        if (typeof el.close === 'function') el.close()
        else el.removeAttribute('open')
      }
      if (opener?.isConnected && opener !== document.body) opener.focus()
      else loadedBoardCode()?.boardFocus.focusIfNone()
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      onKeyDown={keepTab}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
    >
      <div className={styles.body}>
        <h2 className={styles.title} id={titleId}>
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  )
}
