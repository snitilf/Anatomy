import { useEffect, useRef, useState } from 'react'
import { userItemsOf } from '../layer/model'
import { useAppDispatch, useAppStoreApi } from './store'

/** The last time another window's work came in before this field opened. */
function useSince() {
  const store = useAppStoreApi()
  return useState(() => store.getState().merged)[0]
}

/**
 * For a field of an item of the user. The function runs before the words of the user replace what the item holds: when another
 * window wrote that since the field opened with `start`, it goes to a copy.
 */
export function useKeepTheirs(): (start: string, present: string) => void {
  const store = useAppStoreApi()
  const dispatch = useAppDispatch()
  const since = useSince()
  return (start, present) => {
    const { merged } = store.getState()
    if (present !== start && merged && merged !== since) dispatch({ type: 'presentKept' })
  }
}

/** Runs when a field closes because another window deleted its item. */
export function useWhenLost(id: string | undefined, onLost: () => void) {
  const store = useAppStoreApi()
  const since = useSince()
  const latest = useRef(onLost)
  useEffect(() => {
    latest.current = onLost
  })
  useEffect(
    () => () => {
      const { layer, merged } = store.getState()
      if (merged && merged !== since && layer === merged && !userItemsOf(layer).some((u) => u.item.id === id)) latest.current()
    },
    [id, since, store],
  )
}
