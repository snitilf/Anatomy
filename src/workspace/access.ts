import { bridgePath, type BridgeAccess } from './bridge'
import type { Folder, FolderAccess } from './folder'

/** Said when the server refuses a launch ticket, or the folder of one cannot be opened. */
export const REFUSED_TICKET = 'That link was used already, or is older than 5 minutes. Run anatomy again.'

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

export const ticketWaits = (hash: string): boolean => splitHash(hash).tickets.length > 0

/** Takes a launch ticket out of the address, whether it is one that can be claimed or not. It runs before anything else reads the address. */
export function takeTicket(): void {
  const url = new URL(window.location.href)
  const { tickets, rest } = splitHash(url.hash)
  if (tickets.length === 0) return
  url.hash = rest
  window.history.replaceState(window.history.state, '', url)
  ticket = tickets.find((text) => TICKET.test(text))
}

/**
 * Opens the folder of a ticket that the user puts into the address of a page that is open. The browser loads nothing when only
 * the part after `#` changes. Returns a stop function.
 */
export function followTickets(reload: () => void = () => window.location.reload()): () => void {
  const onChange = () => {
    if (ticketWaits(window.location.hash)) reload()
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

/** The folders of a page with a bridge. `picker` is the folder picker of the browser, where there is one. */
export function folderAccess(bridge: BridgeAccess, picker: FolderAccess | undefined): FolderAccess {
  /** The folder of this tab. The tab forgets one that does not exist anymore. */
  const openTab = async (): Promise<Folder | undefined> => {
    const path = tabPath()
    if (path === undefined) return undefined
    const folder = await bridge.open(path)
    if (typeof folder !== 'string') return folder
    if (folder !== 'stopped') setTabPath(undefined)
    return undefined
  }
  return {
    pick: () => (picker ?? bridge).pick(),
    async remember(folder) {
      setTabPath(folder?.path)
      await (folder?.path === undefined && picker ? picker : bridge).remember(folder)
    },
    async recall() {
      const folder = await openTab()
      // A server that does not answer is no reason to show another project in this tab.
      if (folder || tabPath() !== undefined) return folder
      return (await bridge.recall()) ?? (await picker?.recall())
    },
    async launched() {
      const claim = ticket
      ticket = undefined
      if (claim === undefined) {
        const folder = await openTab()
        return folder && { folder }
      }
      let path
      try {
        path = await bridge.claim(claim)
      } catch {
        // The page says already that its server stopped.
        return undefined
      }
      const folder = path === undefined ? 'missing' : await bridge.open(path)
      if (typeof folder === 'string' && folder !== 'stopped') return { notice: REFUSED_TICKET }
      // Also when the server stopped in between: the ticket is spent, and a reload opens the folder of the tab.
      setTabPath(path)
      return typeof folder === 'string' ? undefined : { folder }
    },
  }
}
