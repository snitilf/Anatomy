import { useViewportStore } from '@xyflow/react'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { useSonner } from 'sonner'
import { useAppStore } from '../app/store'
import styles from './MapHint.module.css'

const KEY = 'anatomy:map-hint-seen'

function seen(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}

function remember() {
  try {
    window.localStorage.setItem(KEY, '1')
  } catch {
    // Without storage the hint shows again next time. Nothing else depends on it.
  }
}

/** The hint sits between the line key and the zoom buttons. A map narrower than this leaves no room between them. */
const ROOMY_MAP = 600

/** Tells a first-time visitor that cards move and that the tools below draw. Gone for good after the first use. */
export function MapHint({ mapWidth, onChange }: { mapWidth?: number; onChange?: () => void }) {
  const [open, setOpen] = useState(() => !seen())
  const storeWidth = useViewportStore((s) => s.width)
  const width = mapWidth && mapWidth > 0 ? mapWidth : storeWidth
  // The hint is for a map with room. On a narrower map it is never shown, so it is not used up either.
  const roomy = width >= ROOMY_MAP
  const shown = open && roomy
  // A toast takes the hint's place for as long as it shows. The hint keeps its room, so nothing on the map moves.
  // A toast of the dialog, which has a toaster of its own, is not one.
  const toasting = useSonner().toasts.some((t) => t.toasterId === undefined)
  // A walkthrough holds the bottom of the map with its bar, so the hint waits, unseen and not used up, until it closes.
  const playing = useAppStore((s) => s.walkthrough !== undefined)
  const yielding = toasting || playing

  useLayoutEffect(() => {
    onChange?.()
  }, [shown, width, onChange])

  useEffect(() => {
    if (!open || !roomy || playing) return
    // A press on the close button is its own click. Taking the hint away on the press would remove the button between the
    // press and the release, and the click would never land.
    const done = (event?: Event) => {
      if (event?.target instanceof Element && event.target.closest('[data-hint-close]')) return
      remember()
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') done()
    }
    window.addEventListener('pointerdown', done, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', done, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, roomy, playing])

  if (!open || !roomy) return null
  return (
    <div className={styles.hint} role="note" data-yielding={yielding || undefined} aria-hidden={yielding || undefined}>
      <span>Drag a card to move it. Draw with the tools below.</span>
      <button
        type="button"
        className={styles.close}
        aria-label="Dismiss hint"
        data-hint-close
        onClick={() => {
          remember()
          setOpen(false)
        }}
      >
        <X size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  )
}
