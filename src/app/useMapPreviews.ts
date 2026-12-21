import { useEffect, useState } from 'react'
import { openStore } from '../workspace/db'
import type { MapPreview } from './mapPreviews'
import { useWorkspace } from './workspaceContext'

/**
 * The pictures of the maps of the home page, by `row.key` for a recent folder and by `saved:<id>` for a board that this browser keeps.
 * The work is on its own script and starts after the first paint, once for one list, and stops when the page goes. A script that does not
 * load leaves the cards without a picture.
 */
export function useMapPreviews(): ReadonlyMap<string, MapPreview> {
  const { recentFolders, saved, recentFolder } = useWorkspace()
  const [previews, setPreviews] = useState<ReadonlyMap<string, MapPreview>>(new Map())
  const folders = recentFolders.map(({ key, path }) => ({ key, path }))
  const ids = saved.map((board) => board.id)
  // Whether a folder is gone changes the rows, and does not change the list.
  const list = JSON.stringify([folders, ids])
  useEffect(() => {
    const [paths, kept] = JSON.parse(list) as [typeof folders, string[]]
    if (paths.length + kept.length === 0) return
    const stop = new AbortController()
    const show = (key: string, preview: MapPreview) => setPreviews((before) => new Map(before).set(key, preview))
    void (async () => {
      const { loadMapPreviews } = await import('./mapPreviews')
      const store = await openStore()
      try {
        await loadMapPreviews({ folders: paths, saved: kept, folderOf: recentFolder, store }, show, stop.signal)
      } finally {
        store.close()
      }
    })().catch(() => {})
    return () => stop.abort()
    // The list is the trigger: the rows change as each folder is found to be there, and the work asks for them by key.
  }, [list, recentFolder])
  return previews
}
