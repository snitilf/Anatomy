import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { folderAccess, REFUSED_TICKET, stayAwake, takeTicket, ticketWaits } from './access'
import { bridgeFolderAccess } from './bridge'
import { withStore, type Folder, type FolderAccess } from './folder'

const TOKEN = 'a'.repeat(64)
const TICKET = '0123456789abcdef0123456789abcdef'
const TAB = 'anatomy:tab-folder'
const tab = () => JSON.parse(sessionStorage.getItem(TAB) ?? 'null') as unknown
const stored = () => withStore((store) => store.getFolder())

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  sessionStorage.clear()
})
afterEach(() => {
  // A ticket that a test left is taken out, so no test sees the ticket of another one.
  window.location.hash = '#open='
  takeTicket()
  vi.unstubAllGlobals()
})

const arrive = (hash: string) => {
  window.history.replaceState(null, '', `/${hash}`)
  takeTicket()
}

/** A server with folders by their exact path, and tickets that work once. */
function server(folders: string[], tickets: Record<string, string> = {}) {
  const state = { up: true, known: new Set(folders), left: new Map(Object.entries(tickets)) }
  const calls: { path: string; body: unknown }[] = []
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status })
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!state.up) throw new TypeError('refused')
    const { pathname } = new URL(input as string, 'http://127.0.0.1:1')
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { path?: string; ticket?: string }) : {}
    calls.push({ path: pathname.replace('/__anatomy/bridge', ''), body })
    if (pathname.endsWith('/ticket')) {
      const path = state.left.get(body.ticket ?? '')
      state.left.delete(body.ticket ?? '')
      return path === undefined ? json(404, { error: 'no-ticket' }) : json(200, { path })
    }
    const path = body.path ?? ''
    return state.known.has(path) ? json(200, { root: 'r'.repeat(32), name: path.split('/').pop() }) : json(404, { error: 'missing' })
  }) as typeof fetch
  return { state, calls, fetcher }
}

/** A picker, as a browser that has one gives it. It remembers a handle and never a path. */
function pickerAccess(picked?: Folder) {
  return {
    pick: vi.fn(async () => picked),
    remember: vi.fn((_folder: Folder | undefined) => withStore((store) => store.setFolder('a handle'))),
    recall: vi.fn(async () => ((await stored()) === 'a handle' ? ({ name: 'picked' } as Folder) : undefined)),
  } satisfies FolderAccess
}

/** The access of a page that was just loaded. */
function page(from: ReturnType<typeof server>, picker?: FolderAccess, typed = '/code/typed') {
  const events = { stopped: vi.fn(), back: vi.fn() }
  const bridge = bridgeFolderAccess(
    TOKEN,
    async (open) => {
      const folder = await open(typed)
      return typeof folder === 'string' ? undefined : folder
    },
    from.fetcher,
    events,
  )
  return Object.assign(folderAccess(bridge, picker), { events })
}
const launch = async (access: FolderAccess) => (await access.launched?.()) as { folder?: Folder; notice?: string } | undefined

describe('the launch ticket in the address', () => {
  it.each([
    ['a ticket', `#open=${TICKET}`, ''],
    ['a ticket before a view', `#open=${TICKET}&overview`, '#overview'],
    ['a ticket after a view', `#overview&open=${TICKET}`, '#overview'],
    ['two tickets', `#open=${TICKET}&open=${TICKET}`, ''],
  ])('%s leaves the address, and the page can open the folder', async (_name, hash, rest) => {
    const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
    const entries = window.history.length
    arrive(hash)
    expect(window.location.hash).toBe(rest)
    expect(window.location.href).not.toContain(TICKET)
    expect(window.history.length).toBe(entries)
    expect((await launch(page(from)))?.folder?.name).toBe('shop')
  })

  it.each([
    ['a short one', `#open=${TICKET.slice(1)}`],
    ['a long one', `#open=${TICKET}0`],
    ['capital letters', `#open=${TICKET.toUpperCase()}`],
    ['a path', '#open=/Users/me/shop'],
    ['an encoded one', `#open=%30${TICKET.slice(1)}`],
    ['nothing', '#open='],
  ])('a ticket that is %s leaves the address and is ignored', async (_name, hash) => {
    const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
    arrive(hash)
    expect(window.location.hash).toBe('')
    expect(await launch(page(from))).toBeUndefined()
    expect(from.calls).toEqual([])
  })

  it('leaves every other address, and the state of its history entry, alone', () => {
    for (const hash of ['', '#overview', '#reopen=x', '#opened']) {
      window.history.replaceState({ board: 'shop' }, '', `/?a=1${hash}`)
      takeTicket()
      expect(window.location.href.endsWith(`/?a=1${hash}`)).toBe(true)
      expect(window.history.state).toEqual({ board: 'shop' })
    }
    window.history.replaceState({ board: 'shop' }, '', `/?a=1#open=${TICKET}`)
    takeTicket()
    expect(window.history.state).toEqual({ board: 'shop' })
    expect(window.location.search).toBe('?a=1')
  })

  it('stays on this server when the path of the address starts with two slashes', () => {
    window.history.replaceState(null, '', `http://localhost:3000//other.example/#open=${TICKET}`)
    takeTicket()
    expect(window.location.href).toBe('http://localhost:3000//other.example/')
  })

  it('is seen in an address that the user puts into a page that is open', () => {
    expect(ticketWaits(`#open=${TICKET}`)).toBe(true)
    expect(ticketWaits(`#overview&open=${TICKET}`)).toBe(true)
    expect(ticketWaits('#overview')).toBe(false)
    expect(ticketWaits('')).toBe(false)
  })

  it('without a bridge it goes no further', async () => {
    arrive(`#open=${TICKET}`)
    expect(window.location.hash).toBe('')
  })
})

describe('what a page opens for its tab', () => {
  it('is nothing in a new tab with no ticket, and nothing is asked', async () => {
    const from = server(['/code/shop'])
    expect(await launch(page(from))).toBeUndefined()
    expect(from.calls).toEqual([])
  })

  it('is the folder of the ticket, which the tab opens again after a reload, with or without a picker', async () => {
    for (const picker of [undefined, pickerAccess()]) {
      const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
      arrive(`#open=${TICKET}`)
      expect((await launch(page(from, picker)))?.folder?.name).toBe('shop')
      expect(tab()).toEqual({ bridgePath: '/code/shop' })
      expect((await launch(page(from, picker)))?.folder?.name).toBe('shop')
      expect(from.calls.map((call) => call.path)).toEqual(['/ticket', '/open', '/open'])
    }
  })

  it('keeps the path of the ticket exact, a space at its end included', async () => {
    const path = '/code/ shop  '
    const from = server([path], { [TICKET]: path })
    arrive(`#open=${TICKET}`)
    const access = page(from)
    const found = await launch(access)
    await access.remember(found?.folder)
    expect(tab()).toEqual({ bridgePath: path })
    expect(await stored()).toEqual({ bridgePath: path })
    expect((await launch(page(from)))?.folder).toBeDefined()
    expect(from.calls.flatMap(({ body }) => (body as { path?: string }).path ?? [])).toEqual([path, path])
  })

  it('is the folder of the ticket before the folder of the tab', async () => {
    const from = server(['/code/shop', '/code/blog'], { [TICKET]: '/code/blog' })
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    arrive(`#open=${TICKET}`)
    expect((await launch(page(from)))?.folder?.name).toBe('blog')
    expect(tab()).toEqual({ bridgePath: '/code/blog' })
  })

  it('claims a ticket once: the next question is about the tab', async () => {
    const from = server(['/code/shop'], {})
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    arrive(`#open=${TICKET}`)
    const access = page(from)
    expect(await launch(access)).toEqual({ notice: REFUSED_TICKET })
    expect((await launch(access))?.folder?.name).toBe('shop')
    expect(from.calls.map((call) => call.path)).toEqual(['/ticket', '/open'])
  })

  it('says why a used ticket opens nothing', async () => {
    const from = server(['/code/shop'], {})
    arrive(`#open=${TICKET}`)
    expect(await launch(page(from))).toEqual({ notice: 'That link was used already, or is older than 5 minutes. Run anatomy again.' })
    expect(tab()).toBeNull()
  })

  it('says it too when the folder of the ticket is gone, and leaves the tab as it was', async () => {
    const from = server(['/code/shop'], { [TICKET]: '/code/gone' })
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    arrive(`#open=${TICKET}`)
    expect(await launch(page(from))).toEqual({ notice: REFUSED_TICKET })
    expect(tab()).toEqual({ bridgePath: '/code/shop' })
  })

  it('says only that Anatomy stopped when the server does not answer', async () => {
    const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
    from.state.up = false
    arrive(`#open=${TICKET}`)
    const access = page(from)
    expect(await launch(access)).toBeUndefined()
    expect(access.events.stopped).toHaveBeenCalledOnce()
  })

  it('is nothing when the folder of the tab is gone, and the tab forgets it', async () => {
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/gone' }))
    expect(await launch(page(server([])))).toBeUndefined()
    expect(tab()).toBeNull()
  })

  it('keeps the folder of the tab while the server does not answer, and opens no other one in its place', async () => {
    const from = server(['/code/shop'])
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    from.state.up = false
    const picker = pickerAccess()
    await picker.remember(undefined)
    const access = page(from, picker)
    expect(await launch(access)).toBeUndefined()
    expect(await access.recall()).toBeUndefined()
    expect(tab()).toEqual({ bridgePath: '/code/shop' })
    from.state.up = true
    expect((await launch(page(from, picker)))?.folder?.name).toBe('shop')
  })

  it.each(['not JSON', '{}', '{"bridgePath":1}', 'null'])('ignores %s as the folder of the tab', async (text) => {
    sessionStorage.setItem(TAB, text)
    const from = server(['/code/shop'])
    expect(await launch(page(from))).toBeUndefined()
    expect(from.calls).toEqual([])
  })

  it('works without the storage of the tab: the ticket opens its folder, and the last folder is remembered', async () => {
    const broken = () => {
      throw new DOMException('no', 'SecurityError')
    }
    vi.stubGlobal('sessionStorage', { getItem: broken, setItem: broken, removeItem: broken })
    const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
    arrive(`#open=${TICKET}`)
    const access = page(from)
    const found = await launch(access)
    expect(found?.folder?.name).toBe('shop')
    await access.remember(found?.folder)
    expect(await launch(page(from))).toBeUndefined()
    expect((await page(from).recall())?.name).toBe('shop')
  })
})

describe('the folders of a page with a bridge', () => {
  it('come from the picker where there is one, and from the path dialog otherwise', async () => {
    const picker = pickerAccess({ name: 'picked' } as Folder)
    const from = server(['/code/typed'])
    expect((await page(from, picker).pick())?.name).toBe('picked')
    expect(from.calls).toEqual([])
    expect((await page(from).pick())?.name).toBe('typed')
  })

  it('a folder of the bridge is remembered as its path, for the browser and for the tab', async () => {
    const picker = pickerAccess()
    const from = server(['/code/typed'])
    const access = page(from, picker)
    await access.remember(await page(from).pick())
    expect(await stored()).toEqual({ bridgePath: '/code/typed' })
    expect(tab()).toEqual({ bridgePath: '/code/typed' })
    expect(picker.remember).not.toHaveBeenCalled()
  })

  it('a picked folder is remembered as its handle, and the tab forgets the path it had', async () => {
    const picker = pickerAccess({ name: 'picked' } as Folder)
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    const access = page(server(['/code/shop']), picker)
    await access.remember(await access.pick())
    expect(tab()).toBeNull()
    expect((await access.recall())?.name).toBe('picked')
  })

  it('forgets the folder everywhere when there is none', async () => {
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    const access = page(server(['/code/shop']))
    await access.remember(undefined)
    expect(tab()).toBeNull()
    expect(await stored()).toBeUndefined()
  })

  it('are recalled from the tab, then from the browser, whatever kind the browser holds', async () => {
    const from = server(['/code/shop', '/code/blog'])
    await withStore((store) => store.setFolder({ bridgePath: '/code/blog' }))
    expect((await page(from, pickerAccess()).recall())?.name).toBe('blog')
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    expect((await page(from, pickerAccess()).recall())?.name).toBe('shop')
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/gone' }))
    await withStore((store) => store.setFolder('a handle'))
    expect((await page(from, pickerAccess()).recall())?.name).toBe('picked')
  })

  it('two tabs keep two folders, though the browser remembers one', async () => {
    const from = server(['/code/shop', '/code/blog'])
    const shop = page(from, pickerAccess(), '/code/shop')
    await shop.remember(await page(from, undefined, '/code/shop').pick())
    const first = sessionStorage.getItem(TAB)!
    sessionStorage.clear()
    const blog = page(from, pickerAccess())
    await blog.remember(await page(from, undefined, '/code/blog').pick())
    expect((await launch(page(from, pickerAccess())))?.folder?.name).toBe('blog')
    sessionStorage.setItem(TAB, first)
    expect((await launch(page(from, pickerAccess())))?.folder?.name).toBe('shop')
  })
})

describe('the ping of a page that lives', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('goes out every 30 seconds, from one timer for the page', () => {
    const [first, ping] = [vi.fn(async () => {}), vi.fn(async () => {})]
    stayAwake(first)
    stayAwake(ping)
    vi.advanceTimersByTime(29_999)
    expect(ping).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_001)
    expect(ping).toHaveBeenCalledTimes(3)
    expect(first).not.toHaveBeenCalled()
  })
})
