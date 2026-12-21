import { useCallback, useRef, useState } from 'react'
import type { Folder, FolderAccess, RecentFolder, RecentOpened } from '../workspace/folder'
import type { RecentRow } from './workspaceContext'

/**
 * The recent folders that a page lists: the rows to draw, and what a click does with one. A row says it is gone as soon as its
 * folder is found to be, whether the check at the start or a click found out.
 */
export function useRecentFolders(access: FolderAccess | undefined) {
  const [rows, setRows] = useState<readonly RecentRow[]>([])
  /** False until the list has been read once. */
  const [listed, setListed] = useState(!access?.recent)
  const entries = useRef(new Map<string, RecentFolder>())
  /** Counts the loads, so the answer of an older one is dropped. */
  const load = useRef(0)

  /** Reads the list again, then asks each folder whether it is still there. */
  const refresh = useCallback(async () => {
    if (!access?.recent) return
    const turn = ++load.current
    let list: RecentFolder[]
    try {
      list = await access.recent()
    } catch {
      // The list is a convenience. A failed read keeps the one that is shown.
      setListed(true)
      return
    }
    if (turn !== load.current) return
    entries.current = new Map(list.map((entry) => [entry.key, entry]))
    setListed(true)
    setRows((before) =>
      list.map(({ key, name, path, openedAt, older }) => {
        const known = before.find((row) => row.key === key)
        return {
          key,
          name,
          path,
          ...(openedAt === undefined ? {} : { openedAt }),
          ...(older ? { older } : {}),
          gone: known?.gone ?? false,
          unreadable: known?.unreadable ?? false,
        }
      }),
    )
    await Promise.all(
      list.map(async (entry) => {
        const [gone, unreadable] = await Promise.all([entry.gone().catch(() => false), entry.unreadable().catch(() => false)])
        if (turn === load.current) setRows((before) => before.map((row) => (row.key === entry.key ? { ...row, gone, unreadable } : row)))
      }),
    )
  }, [access])

  /** Starts opening a folder. */
  const open = useCallback((key: string): Promise<RecentOpened> | undefined => entries.current.get(key)?.open(), [])

  /** The folder of a row, from the check that asked whether it is there. Undefined when it is gone, or may not be read. */
  const folderOf = useCallback((key: string): Promise<Folder | undefined> => entries.current.get(key)?.folder?.() ?? Promise.resolve(undefined), [])

  const markGone = useCallback(
    (key: string) => setRows((before) => before.map((row) => (row.key === key ? { ...row, gone: true, unreadable: false } : row))),
    [],
  )

  const markUnreadable = useCallback((key: string) => setRows((before) => before.map((row) => (row.key === key ? { ...row, unreadable: true } : row))), [])

  const forget = useCallback(
    async (key: string) => {
      await entries.current.get(key)?.forget()
      await refresh()
    },
    [refresh],
  )

  return { rows, listed, refresh, open, folderOf, markGone, markUnreadable, forget, find: (key: string) => rows.find((row) => row.key === key) }
}
