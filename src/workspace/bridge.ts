import { z } from 'zod'
import { StorageError } from './db'
import { checkReadSize, withStore, type FileName, type FileStamp, type Folder, type FolderAccess } from './folder'

/*
 * The folder bridge, seen from the page. The local server that served the page reads and writes the `.anatomy` folder of a
 * project the user names by its path (scripts/release/bridge.mjs, ADR 0008). The page never sends a file path after that:
 * it sends the root id the server gave and a name from the fixed list in `filePath`.
 */

const BASE = '/__anatomy/bridge'
const TOKEN_HEADER = 'X-Anatomy-Bridge'
const TOKEN_META = 'meta[name="anatomy-bridge"]'

/** What a user sees when the token or the root id is no longer known to the server, which happens after it restarts. */
export const RESTARTED_MESSAGE = 'Anatomy was restarted. Reload this page.'

/** Why a typed path did not open. `restarted` also covers a server that no longer answers. */
export type OpenFailure = 'missing' | 'not-a-folder' | 'not-absolute' | 'restarted'
/** Asks the bridge to open the folder at a path the user typed. */
export type OpenPath = (path: string) => Promise<Folder | OpenFailure>
/** Shows the user a place to type a path. Resolves with the folder `open` returned, or with `undefined` when the user cancels. */
export type AskPath = (open: OpenPath) => Promise<Folder | undefined>

/** The token the server wrote into the page, or undefined when this page was not served with a bridge. */
export function bridgeToken(doc: Document = document): string | undefined {
  const token = doc.querySelector(TOKEN_META)?.getAttribute('content')
  return token ? token : undefined
}

const opened = z.object({ root: z.string(), name: z.string() })
const stamped = z.object({ lastModified: z.number(), size: z.number() })
const failure = z.object({ error: z.string() })

/** The error code of a refused request, or undefined when the answer is not one of the bridge's. */
async function codeOf(res: Response): Promise<string | undefined> {
  try {
    const parsed = failure.safeParse(await res.json())
    return parsed.success ? parsed.data.error : undefined
  } catch {
    return undefined
  }
}

/** What a user sees when the server refuses a file because it is a link or lies outside the folder. */
export const LINK_MESSAGE = 'Anatomy cannot use that file. It is a link, or it is outside the folder.'

/**
 * Whether the server no longer knows this page. Its new token (`bad-token`) or a root id it does not have (`no-root`) means it
 * restarted. An answer that is not one of the bridge's, from a 403 or a 404, is not the server this page came from.
 */
export function isRestart(status: number, code: string | undefined): boolean {
  if (code === 'bad-token' || code === 'no-root') return true
  return code === undefined && (status === 403 || status === 404)
}

/**
 * The error for a refused request: the restart message when the server no longer knows this page, a plain message for a
 * link or a place outside the folder, else a folder error. `restarted` is told once to the page.
 */
async function refusal(res: Response, message: string, restarted: () => void): Promise<StorageError> {
  const code = await codeOf(res)
  if (isRestart(res.status, code)) {
    restarted()
    return new StorageError('restarted', RESTARTED_MESSAGE)
  }
  if (res.status === 403 && code === 'forbidden') return new StorageError('folder', LINK_MESSAGE)
  return new StorageError('folder', message)
}

/** One folder the bridge has open. `root` is the id the server gave for it. */
export function bridgeFolder(token: string, root: string, name: string, fetcher: typeof fetch = fetch, restarted: () => void = () => {}): Folder {
  const url = (endpoint: string, file: FileName) => `${BASE}/${endpoint}?${new URLSearchParams({ root, name: file }).toString()}`
  const headers = { [TOKEN_HEADER]: token }
  return {
    name,
    async permission() {
      return 'granted'
    },
    async stat(file) {
      const res = await fetcher(url('stat', file), { headers })
      if (res.status === 404 && (await codeOf(res.clone())) === 'missing') return undefined
      if (!res.ok) throw await refusal(res, 'Anatomy could not read the folder.', restarted)
      const parsed = stamped.safeParse(await res.json())
      if (!parsed.success) throw new StorageError('folder', 'Anatomy could not read the folder.')
      return parsed.data
    },
    async read(file) {
      // The size comes first, so a file over its limit is never fetched.
      const before = await this.stat(file)
      if (!before) return undefined
      checkReadSize(file, before.size)
      const res = await fetcher(url('file', file), { headers })
      if (res.status === 404 && (await codeOf(res.clone())) === 'missing') return undefined
      if (!res.ok) throw await refusal(res, 'Anatomy could not read the folder.', restarted)
      const bytes = await res.arrayBuffer()
      const stamp: FileStamp = { lastModified: Number(res.headers.get('X-Anatomy-Modified') ?? before.lastModified), size: bytes.byteLength }
      return { text: new TextDecoder().decode(bytes), stamp }
    },
    async write(file, text) {
      let res: Response
      try {
        res = await fetcher(url('file', file), { method: 'PUT', headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }, body: text })
      } catch (error) {
        throw new StorageError('folder', 'Anatomy could not write to the folder.', { cause: error })
      }
      if (!res.ok) throw await refusal(res, 'Anatomy could not write to the folder.', restarted)
    },
  }
}

/** What is kept to open the same folder after a reload: the path the user typed. */
const remembered = z.object({ bridgePath: z.string() })

/**
 * Folders through the bridge. `ask` shows the user where to type a path. The path is kept in the browser database, so a
 * reload opens the same folder again without a question.
 */
export function bridgeFolderAccess(token: string, ask: AskPath, fetcher: typeof fetch = fetch, onRestarted: () => void = () => {}): FolderAccess {
  const paths = new WeakMap<Folder, string>()
  // The page is told once, however many requests fail after the restart.
  let told = false
  const restarted = () => {
    if (told) return
    told = true
    onRestarted()
  }

  const open: OpenPath = async (path) => {
    let res: Response
    try {
      res = await fetcher(`${BASE}/open`, {
        method: 'POST',
        headers: { [TOKEN_HEADER]: token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
    } catch {
      return 'restarted'
    }
    if (!res.ok) {
      const code = await codeOf(res)
      // A path the server cannot take at all (a NUL byte, far too long) is no folder. Anything else it says means it is not the server this page came from.
      if (code === 'bad-request') return 'missing'
      return code === 'missing' || code === 'not-a-folder' || code === 'not-absolute' ? code : 'restarted'
    }
    const parsed = opened.safeParse(await res.json().catch(() => undefined))
    if (!parsed.success) return 'restarted'
    const folder = bridgeFolder(token, parsed.data.root, parsed.data.name, fetcher, restarted)
    paths.set(folder, path)
    return folder
  }

  return {
    pick: () => ask(open),
    async remember(folder) {
      const path = folder ? paths.get(folder) : undefined
      await withStore((store) => store.setFolder(path === undefined ? undefined : { bridgePath: path }))
    },
    async recall() {
      const value = await withStore((store) => store.getFolder())
      const parsed = remembered.safeParse(value)
      if (!parsed.success) return undefined
      const folder = await open(parsed.data.bridgePath)
      return typeof folder === 'string' ? undefined : folder
    },
  }
}
