import { Tooltip } from '@base-ui/react/tooltip'
import { useRender } from '@base-ui/react/use-render'
import { useEffect, useState, type ReactElement, type Ref, type RefObject } from 'react'
import { focusWasMoved } from './inputMode'
import { Kbd } from './Kbd'
import styles from './Tip.module.css'

/**
 * A short hint for a control, with its shortcut. The control keeps its own accessible name.
 * It says only what the eye cannot see: a label or a shortcut that stands on the control is left out, and with nothing left
 * to say no tooltip opens.
 * The first tooltip waits 450 ms (set on the provider); the next ones open at once while one is open.
 * A tooltip opens and closes in one frame, with no transition (D209).
 */
export function Tip({
  label,
  keys,
  side = 'bottom',
  holdWhile = false,
  container,
  children,
}: {
  label: string
  keys?: string | undefined
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** True while a popup from this control is open. The tooltip stays shut then, and does not open again when focus comes back. */
  holdWhile?: boolean
  /** Where the tooltip is drawn. A control inside a modal dialog needs the dialog, or the tooltip sits behind it. */
  container?: RefObject<HTMLElement | null>
  children: ReactElement
}) {
  const [open, setOpen] = useState(false)
  /** The lines of words that stand on the control. */
  const [seen, setSeen] = useState<(string | null)[]>([])
  if (holdWhile && open) setOpen(false)
  // Escape closes the tooltip and goes on to what is under it, so one press does both, whoever else takes the key.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])
  return (
    <Tooltip.Root
      open={open}
      onOpenChange={(next, details) => {
        // The library takes the key for itself alone, unless told otherwise. The effect above has closed the tooltip.
        if (details.reason === 'escape-key') {
          details.allowPropagation()
          return details.cancel()
        }
        // Focus that the app moved, such as back to a button whose menu closed, is no question about the button.
        if (next && details.reason === 'trigger-focus' && !focusWasMoved()) return
        if (next && holdWhile) return
        const words = next && details.trigger ? wordsOn(details.trigger) : seen
        if (words.includes(label) && (!keys || words.includes(keys))) return
        setSeen(words)
        setOpen(next)
      }}
    >
      <Tooltip.Trigger render={<Bare control={children} />} />
      <Tooltip.Portal container={container}>
        <Tooltip.Positioner className={styles.positioner} side={side} sideOffset={8} collisionPadding={8}>
          <Tooltip.Popup className={styles.tip} role="tooltip">
            {!seen.includes(label) && label}
            {keys && !seen.includes(keys) && <Kbd className={styles.keys}>{keys}</Kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** The words drawn on a control, each as it stands in the page. A word kept for a screen reader alone is a pixel wide, and is not one. */
const wordsOn = (control: Element) =>
  [control as HTMLElement, ...control.querySelectorAll<HTMLElement>('*')]
    .filter((el) => el.offsetWidth > 1 && (el.parentElement?.offsetWidth ?? 0) > 1)
    .flatMap((el) => [...el.childNodes].map((node) => (node.nodeType === Node.TEXT_NODE ? node.textContent : '')))

/**
 * The control under a tooltip, with every prop the tooltip gives it but the open state. A tooltip that shows must never
 * make its control look held down: only a menu or popover the control opens may, and that one sets its own. The props
 * and refs merge the way Base UI merges them for a `render` element.
 */
function Bare({
  control,
  ref,
  'data-popup-open': _shown,
  ...props
}: {
  control: ReactElement
  ref?: Ref<Element>
  'data-popup-open'?: string
} & Record<string, unknown>) {
  return useRender({ render: control, props, ref })
}

export function TipProvider({ children }: { children: ReactElement }) {
  return <Tooltip.Provider delay={450}>{children}</Tooltip.Provider>
}
