import { clsx } from 'clsx'
import { MessageSquare } from 'lucide-react'
import buttons from '../app/buttons.module.css'
import { useDrafts } from '../app/drafts'
import { useAppStore } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { reviewCounts } from '../notes/review'

/**
 * The way into Review, from the bar. It shows when something is in Review, and a press shows Review or goes back to the
 * details. A draft waits in Review too, but it asks for no decision, so the number does not count it.
 */
export function ReviewButton() {
  const ui = useUiApi()
  const tab = useUi((u) => u.tab)
  // Two numbers and not the layer, so a card that moves does not draw the bar again.
  const key = useAppStore((s) => {
    const c = reviewCounts(s.board, s.layer, s.changes)
    return `${c.total}/${c.decisions}`
  })
  const [total, decisions] = key.split('/').map(Number) as [number, number]
  const { drafts } = useDrafts()
  if (total === 0 && drafts.length === 0) return null
  const showing = tab === 'review'
  return (
    <button
      type="button"
      className={clsx(buttons.button, buttons.quiet, buttons.small)}
      aria-pressed={showing}
      onClick={() => {
        ui.setTab(showing ? 'details' : 'review')
        if (!showing) ui.setSidebarOpen(true)
      }}
    >
      <MessageSquare size={14} strokeWidth={1.5} aria-hidden="true" />
      Review
      {decisions > 0 && <span>{decisions}</span>}
    </button>
  )
}
