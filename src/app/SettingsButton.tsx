import { clsx } from 'clsx'
import { Settings2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import buttons from './buttons.module.css'
import { settingsMenuScript } from './onDemand'
import { Tip } from './Tip'

/**
 * The Settings button of the top bar. The menu and the menu library under it are about 40 KB, so they have a script of
 * their own that loads once the page is idle (`preloadWhenIdle`). Until then a plain button that looks the same stands
 * in, and a press on it opens the menu as soon as the script is there. The real menu takes over only while the pointer
 * and the focus are elsewhere, so a tooltip that shows or a focused button never changes under the user.
 */
export function SettingsButton({ className }: { className?: string | undefined }) {
  const loaded = useSyncExternalStore(settingsMenuScript.subscribe, settingsMenuScript.loaded)
  const [pressed, setPressed] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // Once the menu has taken over it stays: the button it replaced can no longer say that the pointer left.
  const [menu, setMenu] = useState(false)
  if (!menu && loaded && (pressed || (!hovered && !focused))) setMenu(true)
  if (menu) return <settingsMenuScript.Component className={className} openAtMount={pressed} />
  return (
    <Tip label="Settings">
      <button
        type="button"
        className={clsx(buttons.button, buttons.quiet, buttons.icon, className)}
        aria-label="Settings"
        aria-haspopup="menu"
        aria-expanded={false}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={() => {
          setPressed(true)
          void settingsMenuScript.load().then((ok) => {
            if (ok) return
            toast.error('The Settings menu could not load.')
            setPressed(false)
          })
        }}
      >
        <Settings2 size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </Tip>
  )
}
