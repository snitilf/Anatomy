import { isBoardId } from '../board/limits'
import { readBridgePath, readChanged, readClaimed, readFailure, readListedCopy, readOpened, readStamp, readVersion, type Opened } from './answers'
import { StorageError } from './db'
import { normalPath } from './normalPath'
import {
  checkReadSize,
  checkRemove,
  FileChangedError,
  FILES,
  readLimit,
  versionOf,
  versionOfText,
  withStore,
  type FileName,
  type FileStamp,
  type FileVersion,
  type Folder,
  type FolderAccess,
  type SafetyCopies,
} from './folder'

/*
 * The folder bridge, seen from the page. The local server that served the page reads and writes the `.anatomy` folder of a
 * project by its path: the one the command `anatomy` named, or one that was open before (scripts/release/bridge.mjs, ADR 0008). The page never sends a file path after that:
 * it sends the root id the server gave and a name from the fixed list in `filePath`.
 */

const BASE = '/__anatomy/bridge'
const TOKEN_HEADER = 'X-Anatomy-Bridge'
const VERSION_HEADER = 'X-Anatomy-Version'
const IF_VERSION_HEADER = 'X-Anatomy-If-Version'
const LINE_HEADER = 'X-Anatomy-Line'
/** A ping ends before the next one goes out. */
const PING_LIMIT_MS = 20_000
const TOKEN_META = 'meta[name="anatomy-bridge"]'

/** What a user sees when the server does not answer, or something else answers in its place. */
export const STOPPED_MESSAGE = 'Anatomy stopped. Start it again.'

/** Why a path did not open. `stopped` also covers an answer that is not the bridge's. */
export type OpenFailure = 'missing' | 'not-a-folder' | 'not-absolute' | 'denied' | 'stopped'
/** Asks the bridge to open the folder at a path. */
export type OpenPath = (path: string) => Promise<Folder | OpenFailure>

/** The token the server wrote into the page, or undefined when this page was not served with a bridge. */
export function bridgeToken(doc: Document = document): string | undefined {
  const token = doc.querySelector(TOKEN_META)?.getAttribute('content')
  return token ? token : undefined
}

/**
 * The token in the HTML of a page the server served, or undefined when it has none. The text is never parsed into a document:
 * one pattern takes 64 hex characters, and anything else is not a page of Anatomy.
 */
export function tokenInPage(html: string): string | undefined {
  return /<meta\s+name="anatomy-bridge"\s+content="([0-9a-f]{64})"\s*\/?>/.exec(html)?.[1]
}

const COPY_ID = /^[0-9a-f]{32}$/

/** The version the server told, or undefined when it told none, as a server of 0.2.0 does. */
const toldVersion = (res: Response): FileVersion | undefined => readVersion(res.headers.get(VERSION_HEADER))
/** The line of `layer.json` that the server told, or undefined when it told none, as a server before the lines does not. */
const toldLine = (res: Response): string | undefined => /^[0-9a-f]{32}$/.exec(res.headers.get(LINE_HEADER) ?? '')?.[0]
const ifVersionHeader = (version: FileVersion | null) => ({ [IF_VERSION_HEADER]: version ?? 'none' })

/** The error code of a refused request, or undefined when the answer is not one of the bridge's. */
async function codeOf(res: Response): Promise<string | undefined> {
  try {
    return readFailure(await res.json())
  } catch {
    return undefined
  }
}

/** What a user sees when the server refuses a file because it is a link or lies outside the folder. */
export const LINK_MESSAGE = 'Cannot use that file. It is a link, or outside the folder.'

/**
 * Whether the server no longer knows this page. Its new token (`bad-token`) or a root id it does not have (`no-root`) means it
 * restarted, or dropped the folder after many others. An answer that is not one of the bridge's, from a 403 or a 404, is not
 * the server this page came from.
 */
export function isRestart(status: number, code: string | undefined): boolean {
  if (code === 'bad-token' || code === 'no-root') return true
  return code === undefined && (status === 403 || status === 404)
}

/** The error for a refused request: a plain message for a link or a place outside the folder, else a folder error. */
async function refusal(res: Response, message: string): Promise<StorageError> {
  if (res.status === 403 && (await codeOf(res)) === 'forbidden') return new StorageError('folder', LINK_MESSAGE)
  return new StorageError('folder', message)
}

/** The error for a refused write or removal. A file that is another version has an error of its own, with the version on disk. */
async function writeRefusal(res: Response, file: FileName): Promise<StorageError | FileChangedError> {
  if (res.status !== 412) return refusal(res, WRITE_FAILED)
  const parsed = readChanged(await res.json().catch(() => undefined))
  return parsed ? new FileChangedError(file, parsed.version) : new StorageError('folder', WRITE_FAILED)
}

/** What the page is told about the server: once when it stops, and once when it answers again. */
export interface BridgeEvents {
  stopped(): void
  back(): void
}

const READ_FAILED = 'Could not read the folder.'
const WRITE_FAILED = 'Could not write to the folder.'

/** The server of this page, as the page knows it: the token of the run it talks to, and whether it answers. */
export interface BridgeServer {
  /** One request to the bridge, with the token of the run the page talks to now. */
  call(endpoint: string, init?: RequestInit): Promise<Response>
  /**
   * Runs `attempt`, and once more after `join` when the server did not answer or no longer knows the page. While the server
   * is down, `join` comes first. There is never more than one join and one repeat.
   */
  send(attempt: () => Promise<Response>, join: () => Promise<unknown>): Promise<Response>
  /** Reads the token of the run that answers now in the page it serves. Calls that fail together make one request. */
  renew(): Promise<void>
  /**
   * Joins the run that answers now, and opens the path in it. Rejects with `message` when the path does not lead to `folder` any
   * more, or leads nowhere.
   */
  join(path: string, folder: string | undefined, message: string): Promise<Opened>
  /** One request that keeps a background server alive. Its answer, or that there is none, says nothing about the server. */
  ping(): Promise<void>
}

/** How the page asks its own server. A test passes a stand-in. */
// oxlint-disable-next-line no-restricted-globals -- the type of the one request the page makes, which goes to its own server
type Fetch = typeof fetch

/** `pagePath` is where the server serves this page, with the token in it. */
export function bridgeServer(
  token: string,
  // oxlint-disable-next-line no-restricted-globals -- the bridge asks the server that served the page, and nothing else
  fetcher: Fetch = fetch,
  events: BridgeEvents = { stopped() {}, back() {} },
  pagePath: () => string = () => location.pathname,
): BridgeServer {
  let current = token
  let down = false
  let renewing: Promise<void> | undefined

  const stopped = (cause?: unknown) => {
    if (!down) {
      down = true
      events.stopped()
    }
    return new StorageError('stopped', STOPPED_MESSAGE, { cause })
  }
  const answered = () => {
    if (!down) return
    down = false
    events.back()
  }

  const call: BridgeServer['call'] = (endpoint, init = {}) => {
    const headers = new Headers(init.headers)
    headers.set(TOKEN_HEADER, current)
    return fetcher(`${BASE}/${endpoint}`, { ...init, headers })
  }

  /** The answer of one attempt. A `failed` one had no answer, or an answer of a server that does not know this page. */
  const attemptOnce = async (attempt: () => Promise<Response>): Promise<{ res: Response } | { failed: unknown }> => {
    try {
      const res = await attempt()
      if (!res.ok) {
        const code = await codeOf(res.clone())
        if (isRestart(res.status, code)) return { failed: code }
      }
      return { res }
    } catch (error) {
      return { failed: error }
    }
  }

  const probe = async () => {
    let html = ''
    try {
      const res = await fetcher(pagePath(), { cache: 'no-store' })
      if (res.ok && res.headers.get('Content-Type')?.startsWith('text/html')) html = await res.text()
    } catch (error) {
      throw stopped(error)
    }
    const next = tokenInPage(html)
    if (next === undefined) throw stopped()
    current = next
  }

  const server: BridgeServer = {
    call,
    async send(attempt, join) {
      const joinFirst = down
      if (joinFirst) await join()
      let result = await attemptOnce(attempt)
      if ('failed' in result && !joinFirst) {
        await join()
        result = await attemptOnce(attempt)
      }
      if ('failed' in result) throw stopped(result.failed)
      answered()
      return result.res
    },
    renew() {
      renewing ??= probe().finally(() => {
        renewing = undefined
      })
      return renewing
    },
    async join(path, folder, message) {
      await server.renew()
      let res: Response
      try {
        res = await call('open', openRequest(path))
      } catch (error) {
        throw stopped(error)
      }
      if (!res.ok) {
        const code = await codeOf(res)
        if (code !== 'missing' && code !== 'not-a-folder' && code !== 'denied') throw stopped()
        answered()
        throw new StorageError('folder', message)
      }
      const parsed = readOpened(await res.json().catch(() => undefined))
      if (!parsed) throw stopped()
      if (folder !== undefined && parsed.folder !== undefined && parsed.folder !== folder) {
        answered()
        throw new StorageError('folder', message)
      }
      return parsed
    },
    async ping() {
      const headers = { [TOKEN_HEADER]: current }
      await fetcher(BASE, { headers, signal: AbortSignal.timeout(PING_LIMIT_MS) }).catch(() => undefined)
    },
  }
  return server
}

const post = (body: object): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
const openRequest = (path: string) => post({ path })

/**
 * One folder the bridge has open. `path` is what the command named or the browser kept, and `first` is what the server answered. When the server
 * restarts, the folder opens its path in the new run by itself, and goes on only when the path leads to the folder it had: a link
 * may name another project by then.
 */
export function bridgeFolder(server: BridgeServer, path: string, first: Opened): Folder {
  let { root, folder } = first
  /** Whether the run that the folder talks to now has told a version. Such a run checks the version that a write names. */
  let checks = false
  const call = async (endpoint: string, file: FileName, init?: RequestInit) => {
    const res = await server.call(`${endpoint}?${new URLSearchParams({ root, name: file }).toString()}`, init)
    if (toldVersion(res) !== undefined) checks = true
    return res
  }
  const attempt = (work: () => Promise<Response>, message: string) =>
    server.send(work, async () => {
      checks = false
      const next = await server.join(path, folder, message)
      root = next.root
      folder ??= next.folder
    })
  const send = (endpoint: string, file: FileName, message: string) => attempt(() => call(endpoint, file), message)

  /**
   * The answer of a server that checks, made here for one that may be too old to check: undefined when the file is the expected
   * version. Not exact, because another page can write between this look and the write. A server of 0.2.0 has nothing better.
   */
  const look = async (file: FileName, expected: FileVersion | null): Promise<Response | undefined> => {
    const res = await call('file', file)
    const missing = res.status === 404 && (await codeOf(res.clone())) === 'missing'
    if (!res.ok && !missing) return res
    const found = missing ? null : await versionOf(await res.arrayBuffer())
    return found === expected ? undefined : new Response(JSON.stringify({ error: 'changed', version: found ?? 'none' }), { status: 412 })
  }

  /** One request about the safety copies of a board. The board and the copy are checked here, so nothing else goes in the address. */
  const askCopies = (endpoint: 'copies' | 'copy', query: Record<string, string>) =>
    attempt(() => server.call(`${endpoint}?${new URLSearchParams({ root, ...query }).toString()}`), READ_FAILED)

  const copies: SafetyCopies = {
    async last(board) {
      if (!isBoardId(board)) return undefined
      const res = await askCopies('copies', { board })
      const found: unknown = res.ok ? await res.json().catch(() => undefined) : undefined
      return typeof found === 'object' && found !== null && 'last' in found && typeof found.last === 'string' ? found.last : undefined
    },
    async list(board) {
      if (!isBoardId(board)) return []
      const res = await askCopies('copies', { board })
      // The server tells this when the folder does not hold the board any more.
      if (res.status === 404 && (await codeOf(res.clone())) === 'no-board') return []
      if (!res.ok) throw await refusal(res, READ_FAILED)
      const found: unknown = await res.json().catch(() => undefined)
      const entries = typeof found === 'object' && found !== null && 'copies' in found ? found.copies : undefined
      if (!Array.isArray(entries)) return []
      return entries.flatMap((entry) => {
        const parsed = readListedCopy(entry)
        return parsed ? [parsed] : []
      })
    },
    async read(board, id) {
      if (!isBoardId(board) || !COPY_ID.test(id)) return undefined
      const res = await askCopies('copy', { board, id })
      if (!res.ok) return undefined
      // A copy that says it is over the limit is not read at all.
      if (Number(res.headers.get('Content-Length')) > readLimit(FILES.layer)) {
        await res.body?.cancel().catch(() => undefined)
        return undefined
      }
      const bytes = await res.arrayBuffer()
      return bytes.byteLength > readLimit(FILES.layer) ? undefined : new TextDecoder().decode(bytes)
    },
  }

  return {
    name: first.name,
    path,
    copies,
    // What the server calls the folder, which every window of every browser on this server agrees on.
    get key() {
      return folder ?? path
    },
    async stat(file) {
      const res = await send('stat', file, READ_FAILED)
      if (res.status === 404 && (await codeOf(res.clone())) === 'missing') return undefined
      if (!res.ok) throw await refusal(res, READ_FAILED)
      const parsed = readStamp(await res.json())
      if (!parsed) throw new StorageError('folder', READ_FAILED)
      return parsed
    },
    async read(file) {
      // The size comes first, so a file over its limit is never fetched.
      const before = await this.stat(file)
      if (!before) return undefined
      checkReadSize(file, before.size)
      const res = await send('file', file, READ_FAILED)
      if (res.status === 404 && (await codeOf(res.clone())) === 'missing') return undefined
      if (!res.ok) throw await refusal(res, READ_FAILED)
      const bytes = await res.arrayBuffer()
      const stamp: FileStamp = { lastModified: Number(res.headers.get('X-Anatomy-Modified') ?? before.lastModified), size: bytes.byteLength }
      const line = toldLine(res)
      return { text: new TextDecoder().decode(bytes), stamp, version: toldVersion(res) ?? (await versionOf(bytes)), ...(line === undefined ? {} : { line }) }
    },
    async write(file, text, { ifVersion } = {}) {
      const version = await versionOfText(text)
      const headers = { 'Content-Type': 'text/plain; charset=utf-8', ...(ifVersion === undefined ? {} : ifVersionHeader(ifVersion)) }
      const res = await attempt(async () => {
        const refused = ifVersion === undefined || checks ? undefined : await look(file, ifVersion)
        if (refused) return refused
        const answer = await call('file', file, { method: 'PUT', headers, body: text })
        // Only a server of 0.2.0 tells no version. Any other answer is not the bridge's, so the text may be nowhere.
        const told = answer.headers.get(VERSION_HEADER)
        if (answer.ok && !(answer.status === 204 && (told === null ? !checks : told === version))) throw new Error('Not an answer of the bridge.')
        return answer
      }, WRITE_FAILED)
      if (!res.ok) throw await writeRefusal(res, file)
      const line = toldLine(res)
      return { version, ...(line === undefined ? {} : { line }) }
    },
    async remove(file, { ifVersion }) {
      checkRemove(file)
      const res = await attempt(async () => {
        const answer = await call('file', file, { method: 'DELETE', headers: ifVersionHeader(ifVersion) })
        if (answer.ok && answer.status !== 204) throw new Error('Not an answer of the bridge.')
        return answer
      }, WRITE_FAILED)
      if (!res.ok) throw await writeRefusal(res, file)
    },
  }
}

export const bridgePath = readBridgePath

export interface BridgeAccess extends FolderAccess {
  open: OpenPath
  /** The folder of a launch ticket, or undefined when the server refuses it. Throws when the server does not answer. */
  claim(ticket: string): Promise<string | undefined>
  ping: BridgeServer['ping']
}

/** Folders through the bridge. The path is kept in the browser database, so a reload opens the same folder again. */
export function bridgeFolderAccess(token: string, fetcher?: Fetch, events?: BridgeEvents, pagePath?: () => string): BridgeAccess {
  const server = bridgeServer(token, fetcher, events, pagePath)
  const send = (endpoint: string, body: object) => server.send(() => server.call(endpoint, post(body)), server.renew)

  const open: OpenPath = async (path) => {
    let res: Response
    try {
      res = await send('open', { path })
    } catch {
      return 'stopped'
    }
    if (!res.ok) {
      const code = await codeOf(res)
      // An answer that is not the bridge's means it is not the server this page came from.
      if (code === undefined) return 'stopped'
      // Any other refusal is a path that leads to no folder: a loop of links, a name that is too long, a NUL byte.
      return code === 'not-a-folder' || code === 'not-absolute' || code === 'denied' ? code : 'missing'
    }
    const parsed = readOpened(await res.json().catch(() => undefined))
    // The server writes the path out (`~`, the separators at its end). A server that does not tell leaves the path as given, trimmed here.
    return parsed ? bridgeFolder(server, parsed.path ?? normalPath(path), parsed) : 'stopped'
  }

  return {
    open,
    ping: server.ping,
    async claim(ticket) {
      const res = await send('ticket', { ticket })
      return res.ok ? readClaimed(await res.json().catch(() => undefined)) : undefined
    },
    async remember(folder) {
      await withStore((store) => store.setFolder(folder && { bridgePath: folder.path }))
    },
    async recall() {
      const path = bridgePath(await withStore((store) => store.getFolder()))
      const folder = path === undefined ? undefined : await open(path)
      return typeof folder === 'string' ? undefined : folder
    },
  }
}
