import { useContext, useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, useAppStoreApi } from '../app/store'
import { useUi } from '../app/ui'
import { CameraSlotContext } from '../canvas/cameraContext'
import { previewFeedback, type FeedbackDraft } from '../feedback/build'
import { noteSections, type NoteSections } from '../feedback/sections'

/**
 * The sections of the notes and what a send would hold now, which the bar and the page both read, so their numbers agree.
 * A card that moves can put a drawing around a part or off it. That is followed while the page is open, and else it is read
 * again as the page opens, so moving a card does not draw the bar.
 */
export function useNoteSections(): { draft: FeedbackDraft; sections: NoteSections } | undefined {
  const store = useAppStoreApi()
  const camera = useContext(CameraSlotContext)
  const open = useUi((u) => u.tab === 'notes')
  const items = useAppStore(
    useShallow((s) => ({
      board: s.board,
      notes: s.layer?.notes,
      marks: s.layer?.marks,
      archive: s.layer?.archive,
      answers: s.layer?.answers,
      kept: s.layer?.kept,
      sent: s.layer?.sent,
      reviewed: s.layer?.reviewed,
      positions: open ? s.layer?.positions : undefined,
      sizes: open ? s.layer?.sizes : undefined,
    })),
  )
  // The map draws its lines with the change and hands them on after it, so they are read once more on the next frame.
  const [scene, setScene] = useState(() => camera.get()?.scene())
  useEffect(() => {
    const frame = requestAnimationFrame(() => setScene(camera.get()?.scene()))
    return () => cancelAnimationFrame(frame)
  }, [open, items.board, items.positions, items.sizes, camera])
  return useMemo(() => {
    const { board, layer } = store.getState()
    if (!board || !layer) return undefined
    const draft = previewFeedback(board, layer, scene ?? camera.get()?.scene())
    return { draft, sections: noteSections(board, layer, draft) }
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- the items are the trigger: the sections read the store, and only these parts of it matter
  }, [items, scene, store, camera])
}
