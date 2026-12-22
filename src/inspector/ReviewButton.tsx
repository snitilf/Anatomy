import { clsx } from 'clsx'
import { Chats } from '../icons/icons'
import { useEffect } from 'react'
import buttons from '../app/buttons.module.css'
import { useDrafts } from '../app/drafts'
import { useAppStore, useAppStoreApi } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { closeReview } from '../app/stepBack'
import { anythingToReview, roundCounts, roundLine } from '../layer/round'
import { loadReview } from './loadReview'

/**
 * The way into Review, from the bar. It shows when something is in Review, and a press shows Review or goes back to the
 * details. A draft waits in Review too, but it asks for no decision, so the number does not count it.
 */
export function ReviewButton() {
  const ui = useUiApi()
  const store = useAppStoreApi()
  const tab = useUi((u) => u.tab)
  // The words and not the layer, so a card that moves does not draw the bar again.
  const line = useAppStore((s) => roundLine(roundCounts(s.board, s.layer, s.changes)))
  const total = useAppStore((s) => roundCounts(s.board, s.layer, s.changes).total)
  const anything = useAppStore((s) => anythingToReview(s.board, s.layer, s.changes))
  const { drafts } = useDrafts()
  const shown = anything || drafts.length > 0
  useEffect(() => {
    if (shown) void loadReview()
  }, [shown])
  if (!shown) return null
  const showing = tab === 'review'
  return (
    <button
      type="button"
      className={clsx(buttons.button, buttons.quiet, buttons.small)}
      aria-pressed={showing}
      data-review-button=""
      onClick={() => {
        if (showing) return closeReview(ui, store.getState().selection)
        ui.setTab('review')
        ui.setSidebarOpen(true)
      }}
    >
      <Chats size={14} />
      Review
      {total > 0 && (
        <>
          {' '}
          <span>{total}</span> <span className="sr-only">({line})</span>
        </>
      )}
    </button>
  )
}
