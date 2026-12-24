import { useOptionsStore, useViewportStore } from '@xyflow/react'
import { useCommand, type CommandView } from '../commands/context'
import { ariaShortcut } from '../commands/keys'
import { Tip } from '../app/Tip'
import { useCamera, type ZoomCommand } from './cameraContext'
import styles from './ZoomBar.module.css'

/** Undo or redo: the first controls of the bar. They keep their tooltip, their shortcut, and their disabled state. */
function HistoryButton({ view }: { view: CommandView }) {
  const Icon = view.command.icon
  return (
    <Tip label={view.label} keys={view.shortcut} side="top">
      <button
        type="button"
        className={styles.button}
        data-history={view.command.id}
        data-command={view.command.id}
        onClick={view.run}
        disabled={!view.enabled}
        aria-label={view.label}
        aria-keyshortcuts={ariaShortcut(view.command.keys?.[0])}
      >
        <Icon size={14} />
      </button>
    </Tip>
  )
}

function ZoomButton({ view, zoom, disabled, onClick }: { view: CommandView; zoom: ZoomCommand; disabled?: boolean; onClick?: () => void }) {
  const camera = useCamera()
  const Icon = view.command.icon
  return (
    <Tip label={view.label} keys={view.shortcut} side="top">
      <button
        type="button"
        className={styles.button}
        data-zoom={zoom}
        data-command={view.command.id}
        onClick={onClick ?? (() => camera.zoom(zoom, true))}
        disabled={disabled}
        aria-label={view.label}
        aria-keyshortcuts={ariaShortcut(view.command.keys?.[0])}
      >
        <Icon size={14} />
      </button>
    </Tip>
  )
}

/** Undo and redo, then zoom out, the zoom level (a click resets it to 100%), zoom in, and fit. */
export function ZoomBar() {
  const camera = useCamera()
  const minZoom = useOptionsStore((s) => s.minZoom)
  const maxZoom = useOptionsStore((s) => s.maxZoom)
  const percent = useViewportStore((s) => Math.round(s.transform[2] * 100))
  const atMin = useViewportStore((s) => s.transform[2] <= minZoom + 1e-3)
  const atMax = useViewportStore((s) => s.transform[2] >= maxZoom - 1e-3)
  const undo = useCommand('undo')
  const redo = useCommand('redo')
  const zoomIn = useCommand('zoom.in')
  const zoomOut = useCommand('zoom.out')
  const reset = useCommand('zoom.reset')
  const fit = useCommand('zoom.fit')

  return (
    <div className={styles.dock}>
      <div className={styles.bar} role="toolbar" aria-label="Zoom">
        <span className={styles.history}>
          <HistoryButton view={undo} />
          <HistoryButton view={redo} />
          <span className={styles.divider} aria-hidden="true" />
        </span>
        <span className={styles.steps}>
          <ZoomButton view={zoomOut} zoom="out" disabled={atMin} />
          <Tip label={reset.label} keys={reset.shortcut} side="top">
            <button
              type="button"
              className={styles.level}
              data-command={reset.command.id}
              onClick={() => camera.zoom('reset', true)}
              aria-label={`Zoom ${percent}%, reset to 100%`}
              aria-keyshortcuts={ariaShortcut(reset.command.keys?.[0])}
            >
              {percent}%
            </button>
          </Tip>
          <ZoomButton view={zoomIn} zoom="in" disabled={atMax} />
          <span className={styles.divider} aria-hidden="true" />
        </span>
        <ZoomButton view={fit} zoom="fit" onClick={fit.run} />
      </div>
    </div>
  )
}
