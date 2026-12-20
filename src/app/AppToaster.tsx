import type { CSSProperties } from 'react'
import { Toaster } from 'sonner'

/**
 * How far up from the bottom of the window a toast sits. The map sets `--toast-base`: right above its bottom controls, in the
 * room a fit keeps free. A walkthrough bar sets `--toast-floor`, which wins, so a toast sits above the bar.
 */
const FLOOR = 'var(--toast-floor, var(--toast-base))'

const LOOK = {
  '--normal-bg': 'var(--raised)',
  '--normal-text': 'var(--fg)',
  '--normal-border': 'var(--border)',
  '--border-radius': 'var(--radius-lg)',
  '--width': 'max-content',
  fontFamily: 'inherit',
} as CSSProperties

/**
 * Short confirmations only. Errors and the save status stay on the page, because they must stay until read.
 * Sonner takes the dark look of the app and skips its motion when the system asks for less.
 */
export function AppToaster({ id }: { id?: string }) {
  // A toaster in a dialog sits at a fixed height, since the map behind the dialog does not set where it goes.
  const offset = { bottom: id ? '72px' : FLOOR }
  return (
    <Toaster
      {...(id ? { id } : {})}
      position="bottom-center"
      // The toaster of the page follows the map. The one inside a dialog stays centered in the window.
      {...(id ? {} : { className: 'map-toaster' })}
      offset={offset}
      mobileOffset={offset}
      theme="dark"
      duration={2500}
      visibleToasts={1}
      style={LOOK}
      toastOptions={{
        style: {
          padding: 'var(--space-2) var(--space-4)',
          fontSize: 13,
          lineHeight: '20px',
          fontWeight: 'var(--weight-strong)',
          boxShadow: 'var(--shadow-float)',
        },
        // The way back, such as Undo, reads as a quiet text button in the accent.
        actionButtonStyle: {
          background: 'transparent',
          color: 'var(--accent-text)',
          fontSize: 13,
          fontWeight: 'var(--weight-strong)',
          padding: '0 var(--space-1)',
          height: 24,
        },
      }}
    />
  )
}
