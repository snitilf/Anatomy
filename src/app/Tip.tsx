import { Tooltip } from '@base-ui/react/tooltip'
import { useRender } from '@base-ui/react/use-render'
import { useEffect, useState, type ReactElement, type Ref, type RefObject } from 'react'
import { Kbd } from './Kbd'
import styles from './Tip.module.css'

/**
 * A short hint for a control, with its shortcut. The control keeps its own accessible name.
 * The first tooltip waits 450 ms (set on the provider); the next ones open at once while one is open.
 * A tooltip opens and closes in one frame, with no transition (D209).
 */
export function Tip({
  label,
  keys,
  side = 'bottom',
  holdWhile = false,
  consumeReturnFocus,
  container,
  children,
}: {
  label: string
  keys?: string | undefined
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** True while a popup from this control is open. The tooltip stays shut then, and does not open again when focus comes back. */
  holdWhile?: boolean
  consumeReturnFocus?: () => boolean
  /** Where the tooltip is drawn. A control inside a modal dialog needs the dialog, or the tooltip sits behind it. */
  container?: RefObject<HTMLElement | null>
  children: ReactElement
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    // Only a control that gets focus back from a popup listens. A map holds a tooltip on every mark, and those stay idle.
    if (!consumeReturnFocus) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Tab') consumeReturnFocus?.()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [consumeReturnFocus])
  if (holdWhile && open) setOpen(false)
  return (
    <Tooltip.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next && details.reason === 'trigger-focus' && consumeReturnFocus?.()) return
        if (next && holdWhile) return
        setOpen(next)
      }}
    >
      <Tooltip.Trigger
        render={<Bare control={children} />}
        onBlur={() => {
          consumeReturnFocus?.()
        }}
        onPointerDown={() => {
          consumeReturnFocus?.()
        }}
        onKeyDown={() => {
          consumeReturnFocus?.()
        }}
      />
      <Tooltip.Portal container={container}>
        <Tooltip.Positioner className={styles.positioner} side={side} sideOffset={8} collisionPadding={8}>
          <Tooltip.Popup className={styles.tip} role="tooltip">
            {label}
            {keys && <Kbd className={styles.keys}>{keys}</Kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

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
}: { control: ReactElement; ref?: Ref<Element>; 'data-popup-open'?: string } & Record<string, unknown>) {
  return useRender({ render: control, props, ref })
}

export function TipProvider({ children }: { children: ReactElement }) {
  return <Tooltip.Provider delay={450}>{children}</Tooltip.Provider>
}
