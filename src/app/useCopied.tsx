import { useEffect, useState } from 'react'
import { Check, Copy } from '../icons/icons'

/** How long the check mark stays. */
const SHOWN = 2000

/**
 * What a copy button shows: its icon, which is a check mark for a moment after a copy that worked. `said` tells a screen
 * reader the same, and goes beside the button. `copied` is called after the copy.
 */
export function useCopied() {
  const [times, setTimes] = useState(0)
  useEffect(() => {
    if (times === 0) return
    const timer = window.setTimeout(() => setTimes(0), SHOWN)
    return () => window.clearTimeout(timer)
  }, [times])
  return {
    icon: times > 0 ? <Check size={14} /> : <Copy size={14} />,
    said: (
      <span className="sr-only" aria-live="polite">
        {times > 0 && 'Copied'}
      </span>
    ),
    copied: () => setTimes((n) => n + 1),
  }
}
