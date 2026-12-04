import { bridgePath, bridgeToken, type BridgeAccess } from './bridge'
import { browserFolder, isGoneFolder, pickedFolder, withStore, type Folder, type FolderAccess, type GoneFolder } from './folder'
import { folderName, lostMessage, recentRows } from './recent'
import { untilReady } from './untilReady'

/** Said when the server refuses a launch ticket. */
export const REFUSED_TICKET = 'That link was used already, or is older than 5 minutes. Run anatomy again.'

/** Said when the folder of a ticket or of the tab cannot be opened, by why the server did not open it. */
const folderGone = (path: string, why: string) => lostMessage(folderName(path), path, why === 'denied')

/** Where a tab keeps its folder. The storage of a tab belongs to it alone and lives through a reload. */
const TAB_KEY = 'anatomy:tab-folder'
const PING_MS = 30_000

const TICKET = /^[0-9a-f]{32}$/
/** Splits the part of an address after `#` into the launch tickets in it and the rest. */
function splitHash(hash: string): { tickets: string[]; rest: string } {
  const parts = hash.replace(/^#/, '').split('&')
  const isTicket = (part: string) => part.startsWith('open=')
  return { tickets: parts.filter(isTicket).map((part) => part.slice('open='.length)), rest: parts.filter((part) => !isTicket(part)).join('&') }
}

/** The ticket that this page was opened with, until it is claimed. */
let ticket: string | undefined

/** Takes a launch ticket out of the address, whether it is one that can be claimed or not. It runs before anything else reads the address. */
export function takeTicket(): void {
  const url = new URL(window.location.href)
  const { tickets, rest } = splitHash(url.hash)
  if (tickets.length === 0) return
  url.hash = rest
  window.history.replaceState(window.history.state, '', url)
  ticket = tickets.find((text) => TICKET.test(text))
}

/** The folders that are being remembered. A page that is left before they are written never lists them. */
const remembering = new Set<Promise<unknown>>()

/** The longest that a reload waits for a folder to be remembered. */
const REMEMBER_WAIT_MS = 2000

/** Runs `then` now, or when the folders that are being remembered are written, or after a short wait. */
function afterRemembering(then: () => void): void {
  if (remembering.size === 0) {
    then()
    return
  }
  const wait = new Promise<void>((resolve) => void setTimeout(resolve, REMEMBER_WAIT_MS))
  void Promise.race([Promise.allSettled([...remembering]), wait]).then(then)
}

/**
 * Opens the folder of a ticket that the user puts into the address of a page that is open. The browser loads nothing when only
 * the part after `#` changes. A page with no bridge has no folder to open, so it only takes the ticket out.
 * Returns a stop function.
 */
export function followTickets(reload: () => void = () => window.location.reload()): () => void {
  const onChange = () => {
    if (bridgeToken() === undefined) takeTicket()
    else if (splitHash(window.location.hash).tickets.length > 0) afterRemembering(reload)
  }
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

/** The folder of this tab. Storage that is turned off, or that holds something else, names none. */
function tabPath(): string | undefined {
  try {
    return bridgePath(JSON.parse(sessionStorage.getItem(TAB_KEY) ?? 'null'))
  } catch {
    return undefined
  }
}

function setTabPath(path: string | undefined): void {
  try {
    if (path === undefined) sessionStorage.removeItem(TAB_KEY)
    else sessionStorage.setItem(TAB_KEY, JSON.stringify({ bridgePath: path }))
  } catch {
    // Without storage the tab opens what the browser opened last, as a new tab does.
  }
}

let timer: ReturnType<typeof setInterval> | undefined

/** Pings the server while the page lives, also when no folder is open. A background server stops when no page asks it for 5 minutes. */
export function stayAwake(ping: () => Promise<void>): void {
  clearInterval(timer)
  timer = setInterval(() => void ping(), PING_MS)
}

/** The answer of `ask`, which rejects while the server does not answer. It asks again until then. */
async function whenBack<T>(ask: () => Promise<T>): Promise<T> {
  const answers: T[] = []
  await untilReady(async () => answers.push(await ask()) > 0)
  return answers[0] as T
}

/** The folders of a page with a bridge. `picker` is the folder picker of the browser, where there is one. */
export function folderAccess(bridge: BridgeAccess, picker: FolderAccess | undefined): FolderAccess {
  /** A folder of the bridge that can tell when its path leads nowhere any more. */
  const withGone = (folder: Folder): Folder => {
    const { path } = folder
    if (path === undefined) return folder
    return {
      ...folder,
      async gone() {
        const found = await bridge.open(path)
        // A folder that may not be read is there, so it is not gone.
        return typeof found === 'string' && found !== 'stopped' && found !== 'denied'
      },
    }
  }
  const open: BridgeAccess['open'] = async (path) => {
    const found = await bridge.open(path)
    return typeof found === 'string' ? found : withGone(found)
  }
  /** The folder that the browser remembers, when it is a path that the server cannot open. */
  const lostPath = async (): Promise<GoneFolder | undefined> => {
    const path = bridgePath(await withStore((store) => store.getFolder()))
    if (path === undefined) return undefined
    const found = await bridge.open(path)
    if (typeof found !== 'string' || found === 'stopped') return undefined
    return { kind: 'gone', name: folderName(path), path, ...(found === 'denied' ? { unreadable: true as const } : {}) }
  }
  /** Whether the page opened something. A folder of a ticket or of the tab that is found later does not take the tab. */
  let chosen = false
  /** The folder of this tab. The tab forgets one that cannot be opened, but not while the server does not answer. */
  const openTab = async (): Promise<{ folder: Folder } | { notice: string } | undefined> => {
    const path = tabPath()
    if (path === undefined) return undefined
    const folder = await open(path)
    if (typeof folder !== 'string') return { folder }
    if (folder === 'stopped') return undefined
    if (!chosen) setTabPath(undefined)
    return { notice: folderGone(path, folder) }
  }

  /** The folder of a ticket. While the server does not answer, the page says so and the ticket waits. */
  const openTicket = async (id: string): Promise<{ folder: Folder } | { notice: string }> => {
    const path = await whenBack(() => bridge.claim(id))
    if (path === undefined) return { notice: REFUSED_TICKET }
    const before = tabPath()
    const folder = await whenBack(async () => {
      const found = await open(path)
      if (found !== 'stopped') return found
      // The ticket is spent, so a reload finds the folder in the tab, unless the user opened another one while the page waits.
      if (!chosen) setTabPath(path)
      throw new Error(found)
    })
    // The tab keeps the folder it had when the one of the ticket is gone.
    const found = typeof folder !== 'string'
    if (!chosen) setTabPath(found ? path : before === path ? undefined : before)
    return found ? { folder } : { notice: folderGone(path, folder) }
  }
  return {
    async pick() {
      const folder = await (picker ?? bridge).pick()
      return folder && withGone(folder)
    },
    async remember(folder) {
      chosen = true
      setTabPath(folder?.path)
      // A folder of the browser is listed by the picker, which remembers it. The list does not wait for the remembered folder.
      const listed = folder?.path === undefined ? undefined : withStore((store) => store.rememberRecentFolder({ bridgePath: folder.path }))
      listed?.catch(() => {})
      const work = (async () => {
        try {
          await (folder?.path === undefined && picker ? picker : bridge).remember(folder)
        } finally {
          await listed
        }
      })()
      remembering.add(work)
      try {
        await work
      } finally {
        remembering.delete(work)
      }
    },
    async recall() {
      const tab = await openTab()
      if (tab && 'folder' in tab) return tab.folder
      // A server that does not answer is no reason to show another project in this tab.
      if (tabPath() !== undefined) return undefined
      const remembered = await bridge.recall()
      if (remembered) return isGoneFolder(remembered) ? remembered : withGone(remembered)
      return (await lostPath()) ?? (await picker?.recall())
    },
    async recent() {
      let items = await withStore((store) => store.getRecentOpened())
      // A path that an older page stored with a `~` is the full path once the server has spelled it out. It takes its place in the list.
      const typed = items.filter((item) => bridgePath(item.entry)?.startsWith('~'))
      if (typed.length > 0) {
        await Promise.all(
          typed.map(async ({ entry }) => {
            const found = await open(bridgePath(entry) as string)
            if (typeof found !== 'string' && found.path !== undefined) await withStore((store) => store.replaceRecentFolder(entry, { bridgePath: found.path }))
          }),
        ).catch(() => {})
        items = await withStore((store) => store.getRecentOpened())
      }
      const openedAt = new Map(items.flatMap(({ entry, openedAt }) => (openedAt === undefined ? [] : [[entry, openedAt] as const])))
      const [handleFolder, keyed] = picker ? [browserFolder, pickedFolder] : []
      const forget = (entry: unknown) => withStore((store) => store.forgetRecentFolder(entry))
      return recentRows(
        items.map((item) => item.entry),
        { open, handleFolder, keyed, forget, openedAt },
      )
    },
    leave() {
      chosen = true
      setTabPath(undefined)
    },
    async launched() {
      const claim = ticket
      ticket = undefined
      return claim === undefined ? openTab() : openTicket(claim)
    },
  }
}
