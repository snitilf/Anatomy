import { useEffect, useMemo, useState } from 'react'
import type { MapDrawing } from './MapDrawing'
import type { MapPreview } from './mapPreviews'
import { useWorkspace } from './workspaceContext'

/** On its own, as in `boardCode`: a chain on the `import()` itself would not see a stylesheet that fails. */
const importPreviews = () => import('./mapPreviews')

/** A picture, and `fresh` when it was not kept from before: the card fades it in. */
export type DrawnPreview = MapPreview & { readonly fresh?: true }

/**
 * The pictures of the maps of the home page, by `row.key` for a recent folder and by `saved:<id>` for a board that the page lists as kept
 * in this browser. The work is on its own script and starts after the first paint, once for one list, and stops when the page goes.
 * A script that does not load leaves the cards without a picture. `Drawing` draws one, and comes with that script.
 */
export function useMapPreviews(boards: readonly { id: string }[]): { previews: ReadonlyMap<string, DrawnPreview>; Drawing: typeof MapDrawing | undefined } {
  const { recentFolders, recentFolder } = useWorkspace()
  const [previews, setPreviews] = useState<ReadonlyMap<string, DrawnPreview>>(new Map())
  const [Drawing, setDrawing] = useState<typeof MapDrawing>()
  // Whether a folder is gone changes the rows, and does not change the list: the work starts once for one list.
  const list = JSON.stringify([recentFolders.map(({ key, path }) => [key, path]), boards.map((board) => board.id)])
  // eslint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- the list is the trigger: the rows change as each folder is found to be there
  const asked = useMemo(() => ({ folders: recentFolders.map(({ key, path }) => ({ key, path })), saved: boards.map((board) => board.id) }), [list])
  useEffect(() => {
    if (asked.folders.length + asked.saved.length === 0) return
    const stop = new AbortController()
    const show = (key: string, preview: MapPreview, cached?: true) =>
      setPreviews((before) => new Map(before).set(key, cached ? preview : { ...preview, fresh: true }))
    void importPreviews()
      .then(({ MapDrawing, showMapPreviews }) => {
        setDrawing(() => MapDrawing)
        return showMapPreviews({ ...asked, folderOf: recentFolder }, show, stop.signal)
      })
      .catch(() => {})
    return () => stop.abort()
  }, [asked, recentFolder])
  return { previews, Drawing }
}
