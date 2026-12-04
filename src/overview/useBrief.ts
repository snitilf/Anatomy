import { useContext, useDeferredValue, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../app/store'
import { CameraSlotContext } from '../canvas/cameraContext'
import { previewFeedback, unsentCount } from '../feedback/build'
import { yoursRows } from '../inspector/yoursRows'
import { LESSON_IDS } from '../lessons/catalog'
import { briefBase, briefView, type BriefBase, type BriefView } from './brief'
import type { Page } from './pageState'

const LESSON_SET: ReadonlySet<string> = new Set(LESSON_IDS)

export interface Brief {
  base: BriefBase
  view: BriefView
}

/**
 * What the page shows: the part of it that no filter changes, made once for a board and a layer, and the lists that the
 * filter keeps. Returns `undefined` while no board is open.
 */
export function useBrief(page: Pick<Page, 'query' | 'undecided' | 'between'>): Brief | undefined {
  const { board, layer, changes } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer, changes: s.changes })))
  const camera = useContext(CameraSlotContext)
  const base = useMemo(() => {
    if (!board || !layer) return undefined
    const draft = previewFeedback(board, layer, camera.get()?.scene())
    const skipped = new Map(draft.skipped.map((s) => [s.id, s.reason]))
    return briefBase({ board, layer, changes, lessons: LESSON_SET, yours: yoursRows(board, layer, skipped), unsent: unsentCount(draft) })
  }, [board, layer, changes, camera])
  const { undecided, between } = page
  // The field takes the key at once. The lists of a long board catch up in the next render, so a key never waits for them.
  const query = useDeferredValue(page.query)
  const view = useMemo(() => (base ? briefView(base, { query, undecided, between }) : undefined), [base, query, undecided, between])
  return base && view ? { base, view } : undefined
}
