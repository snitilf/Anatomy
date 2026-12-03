import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { folderAccess, followTickets, REFUSED_TICKET, stayAwake, takeTicket } from './access'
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

/** A server with folders by their exact path, and tickets that work once. `refuses` holds the answer for a path that it cannot open. */
function server(folders: string[], tickets: Record<string, string> = {}) {
  const state = { up: true, known: new Set(folders), left: new Map(Object.entries(tickets)), refuses: new Map<string, [number, string]>() }
  const calls: { path: string; body: unknown }[] = []
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status })
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!state.up) throw new TypeError('refused')
    const { pathname } = new URL(input as string, 'http://127.0.0.1:1')
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { path?: string; ticket?: string }) : {}
    if (!pathname.startsWith('/__anatomy/bridge')) {
      return new Response(`<meta name="anatomy-bridge" content="${TOKEN}">`, { headers: { 'Content-Type': 'text/html' } })
    }
    calls.push({ path: pathname.replace('/__anatomy/bridge', ''), body })
    if (pathname.endsWith('/ticket')) {
      const path = state.left.get(body.ticket ?? '')
      state.left.delete(body.ticket ?? '')
      return path === undefined ? json(404, { error: 'no-ticket' }) : json(200, { path })
    }
    const path = body.path ?? ''
    const refused = state.refuses.get(path)
    if (refused) return json(refused[0], { error: refused[1] })
    return state.known.has(path) ? json(200, { root: 'r'.repeat(32), name: path.split('/').pop() }) : json(404, { error: 'missing' })
  }) as typeof fetch
  return { state, calls, fetcher }
}

/** The same server, which stops as soon as it has answered a ticket. */
function stopsAfterTicket(from: ReturnType<typeof server>): typeof from {
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const answer = await from.fetcher(input, init)
    if ((input as string).endsWith('/ticket')) from.state.up = false
    return answer
  }) as typeof fetch
  return { ...from, fetcher }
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

  const CANNOT_OPEN: [string, number, string][] = [
    ['is gone', 404, 'missing'],
    ['is a file', 400, 'not-a-folder'],
    ['is forbidden', 403, 'forbidden'],
    ['is a loop of links, or has a name that is too long', 500, 'io'],
    ['is not a path', 400, 'not-absolute'],
  ]

  it.each(CANNOT_OPEN)('says which folder it could not find when the one of the ticket %s, and leaves the tab as it was', async (_name, status, code) => {
    const path = '/code/ gone '
    const from = server(['/code/shop'], { [TICKET]: path })
    from.state.refuses.set(path, [status, code])
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/shop' }))
    arrive(`#open=${TICKET}`)
    const access = page(from)
    expect(await launch(access)).toEqual({ notice: 'Anatomy could not find the folder at /code/ gone .' })
    expect(tab()).toEqual({ bridgePath: '/code/shop' })
    expect(access.events.stopped).not.toHaveBeenCalled()
  })

  it('is asked for once when the folder of the ticket is the one of the tab, and the tab forgets it', async () => {
    const from = server([], { [TICKET]: '/code/gone' })
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/gone' }))
    arrive(`#open=${TICKET}`)
    expect(await launch(page(from))).toEqual({ notice: 'Anatomy could not find the folder at /code/gone.' })
    expect(tab()).toBeNull()
  })

  it.each(CANNOT_OPEN)('says it too when the folder of the tab %s, and the tab forgets it', async (_name, status, code) => {
    const from = server([])
    from.state.refuses.set('/code/gone', [status, code])
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/gone' }))
    const access = page(from)
    expect(await launch(access)).toEqual({ notice: 'Anatomy could not find the folder at /code/gone.' })
    expect(tab()).toBeNull()
    expect(await launch(access)).toBeUndefined()
  })

  it('waits with its ticket while the server does not answer, and opens the folder when it is back', async () => {
    vi.useFakeTimers()
    try {
      const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
      from.state.up = false
      arrive(`#open=${TICKET}`)
      const access = page(from)
      const found = launch(access)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(access.events.stopped).toHaveBeenCalledOnce()
      expect(from.state.left.size).toBe(1)
      from.state.up = true
      await vi.advanceTimersByTimeAsync(3_000)
      expect((await found)?.folder?.name).toBe('shop')
      expect(tab()).toEqual({ bridgePath: '/code/shop' })
      expect(access.events.back).toHaveBeenCalledOnce()
      expect(from.calls.map((call) => call.path)).toEqual(['/ticket', '/open'])
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['opens it when the server is back', ['/code/shop'], '/code/shop'],
    ['says when it is gone by then', [], '/code/blog'],
  ])('a server that stops between the ticket and the folder: the page waits, and %s', async (_name, left, kept) => {
    vi.useFakeTimers()
    try {
      const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
      sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/blog' }))
      arrive(`#open=${TICKET}`)
      const found = launch(page(stopsAfterTicket(from)))
      await vi.advanceTimersByTimeAsync(5_000)
      // The ticket is spent, so a reload must find the folder in the tab.
      expect(tab()).toEqual({ bridgePath: '/code/shop' })
      Object.assign(from.state, { up: true, known: new Set(left) })
      await vi.advanceTimersByTimeAsync(3_000)
      const { folder, notice } = (await found)!
      expect(folder?.name ?? notice).toBe(left.length > 0 ? 'shop' : 'Anatomy could not find the folder at /code/shop.')
      expect(tab()).toEqual({ bridgePath: kept })
    } finally {
      vi.useRealTimers()
    }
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

  it('keeps a folder that the user opened while the page waited, when the one of the ticket is gone', async () => {
    vi.useFakeTimers()
    try {
      const from = server([], { [TICKET]: '/code/gone' })
      arrive(`#open=${TICKET}`)
      const access = page(stopsAfterTicket(from))
      const found = launch(access)
      await vi.advanceTimersByTimeAsync(2_000)
      void access.remember({ path: '/code/typed' } as Folder)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(tab()).toEqual({ bridgePath: '/code/typed' })
      from.state.up = true
      await vi.advanceTimersByTimeAsync(2_000)
      expect((await found)?.notice).toBe('Anatomy could not find the folder at /code/gone.')
      expect(tab()).toEqual({ bridgePath: '/code/typed' })
    } finally {
      vi.useRealTimers()
    }
  })

  const MEANWHILE: [string, unknown, (access: FolderAccess) => unknown][] = [
    ['another folder', { bridgePath: '/code/typed' }, async (access) => access.remember(await access.pick())],
    ['a board that is in no folder', null, (access) => access.leave?.()],
  ]

  it.each(
    MEANWHILE.flatMap(([name, kept, open]) => [['/code/shop'], []].map((left) => [name, left.length > 0 ? 'opens' : 'is gone', left, kept, open] as const)),
  )('keeps %s that the user opened while the server was stopped, when the folder of the ticket %s', async (_name, _end, left, kept, open) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const from = server(['/code/shop', '/code/typed'], { [TICKET]: '/code/shop' })
      const stopping = stopsAfterTicket(from)
      sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/blog' }))
      arrive(`#open=${TICKET}`)
      const access = page(stopping)
      const found = launch(access)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(tab()).toEqual({ bridgePath: '/code/shop' })
      // The server is back for the folder that the user types, and not yet for the one of the ticket.
      from.state.up = true
      await open(access)
      from.state.up = false
      await vi.advanceTimersByTimeAsync(2_000)
      expect(tab()).toEqual(kept)
      Object.assign(from.state, { up: true, known: new Set(left) })
      await vi.advanceTimersByTimeAsync(2_000)
      expect(await found).toBeDefined()
      expect(tab()).toEqual(kept)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not take the tab from a board that the user opened before the ticket was claimed', async () => {
    const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
    arrive(`#open=${TICKET}`)
    const access = page(from)
    access.leave?.()
    await launch(access)
    expect(tab()).toBeNull()
  })

  it('keeps a folder that the user opened while the page looked for the one of the tab, which is gone', async () => {
    const from = server(['/code/typed'])
    sessionStorage.setItem(TAB, JSON.stringify({ bridgePath: '/code/gone' }))
    const access = page(from)
    const found = launch(access)
    await access.remember(await access.pick())
    expect((await found)?.notice).toBe('Anatomy could not find the folder at /code/gone.')
    expect(tab()).toEqual({ bridgePath: '/code/typed' })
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

  it('a board that is in no folder: only the tab forgets its folder, and the browser keeps the one it opened last', async () => {
    const access = page(server(['/code/typed']))
    await access.remember(await access.pick())
    access.leave?.()
    expect(tab()).toBeNull()
    expect(await stored()).toEqual({ bridgePath: '/code/typed' })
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

describe('a ticket in the address of a page that is open', () => {
  const reload = vi.fn()
  const change = (hash: string) => {
    window.history.replaceState(null, '', `/${hash}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }
  afterEach(() => {
    reload.mockClear()
    document.head.innerHTML = ''
  })
  beforeAll(() => followTickets(reload))

  it('loads the page again, so that the page opens its folder', () => {
    document.head.innerHTML = `<meta name="anatomy-bridge" content="${TOKEN}">`
    change('#overview')
    expect(reload).not.toHaveBeenCalled()
    change(`#open=${TICKET}`)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('waits for a folder that is being remembered, so the folder is listed after the load', async () => {
    document.head.innerHTML = `<meta name="anatomy-bridge" content="${TOKEN}">`
    // The address that the test before left changes in a task of its own.
    await new Promise((resolve) => setTimeout(resolve, 0))
    reload.mockClear()
    let written!: () => void
    const picker = { ...pickerAccess(), remember: vi.fn(() => new Promise<void>((resolve) => (written = resolve))) }
    const remembering = page(server(['/code/shop']), picker).remember(undefined)
    change(`#open=${TICKET}`)
    await Promise.resolve()
    expect(reload).not.toHaveBeenCalled()
    written()
    await remembering
    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
  })

  it('only leaves the address where no server can open a folder', () => {
    change(`#open=${TICKET}&overview`)
    expect(reload).not.toHaveBeenCalled()
    expect(window.location.hash).toBe('#overview')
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

describe('the recent folders of a page with a bridge', () => {
  const recent = (access: FolderAccess) => access.recent!()
  const listed = () => withStore((store) => store.getRecentFolders())

  it('gain the folder that a page opens, as its path, and the one before it stays', async () => {
    const from = server(['/code/shop', '/code/blog'])
    const access = page(from)
    await access.remember(await page(from, undefined, '/code/shop').pick())
    await access.remember(await page(from, undefined, '/code/blog').pick())
    expect(await listed()).toEqual([{ bridgePath: '/code/blog' }, { bridgePath: '/code/shop' }])
    expect((await recent(access)).map((row) => [row.name, row.path])).toEqual([
      ['blog', '/code/blog'],
      ['shop', '/code/shop'],
    ])
  })

  it('gain the folder that a launch ticket opens, once the page remembers it', async () => {
    const from = server(['/code/shop'], { [TICKET]: '/code/shop' })
    arrive(`#open=${TICKET}`)
    const access = page(from)
    const folder = (await launch(access))?.folder
    await access.remember(folder)
    expect(await listed()).toEqual([{ bridgePath: '/code/shop' }])
  })

  it('gain a picked folder through the picker, and not as a path', async () => {
    const picker = pickerAccess({ name: 'picked' } as Folder)
    const access = page(server([]), picker)
    await access.remember(await access.pick())
    expect(picker.remember).toHaveBeenCalledOnce()
    expect((await listed()).filter((entry) => typeof entry === 'object')).toEqual([])
  })

  it('lose a folder when none is remembered, and the list stays as it was', async () => {
    const from = server(['/code/shop'])
    const access = page(from)
    await access.remember(await page(from, undefined, '/code/shop').pick())
    await access.remember(undefined)
    expect(await listed()).toEqual([{ bridgePath: '/code/shop' }])
  })

  it('open a folder that is there, and say a folder that is not there is gone', async () => {
    const from = server(['/code/shop'])
    await withStore(async (store) => {
      await store.rememberRecentFolder({ bridgePath: '/code/old' })
      await store.rememberRecentFolder({ bridgePath: '/code/shop' })
    })
    const [shop, old] = await recent(page(from))
    expect(await shop!.gone()).toBe(false)
    expect(await old!.gone()).toBe(true)
    expect(await old!.open()).toBe('gone')
    expect(((await shop!.open()) as { folder: Folder }).folder.name).toBe('shop')
  })

  it('say nothing is gone while the server does not answer', async () => {
    const from = server(['/code/shop'])
    await withStore((store) => store.rememberRecentFolder({ bridgePath: '/code/shop' }))
    const [row] = await recent(page(from))
    from.state.up = false
    expect(await row!.gone()).toBe(false)
    expect(await row!.open()).toBe('stopped')
  })

  it('forget an entry, and the folder the browser remembers when it is that one', async () => {
    const from = server(['/code/shop', '/code/blog'])
    const access = page(from)
    await access.remember(await page(from, undefined, '/code/shop').pick())
    await access.remember(await page(from, undefined, '/code/blog').pick())
    const rows = await recent(access)
    await rows[0]!.forget()
    expect(await listed()).toEqual([{ bridgePath: '/code/shop' }])
    expect(await stored()).toBeUndefined()
  })

  it('give a folder of the bridge a way to say it is gone', async () => {
    const from = server(['/code/typed'])
    const folder = await page(from).pick()
    expect(await folder!.gone?.()).toBe(false)
    from.state.known.delete('/code/typed')
    expect(await folder!.gone?.()).toBe(true)
    from.state.up = false
    expect(await folder!.gone?.()).toBe(false)
  })
})

describe('the folder that the browser remembers when it is not there any more', () => {
  it('is said gone, with its path, when the server cannot open it', async () => {
    await withStore((store) => store.setFolder({ bridgePath: '/code/old' }))
    expect(await page(server([])).recall()).toEqual({ kind: 'gone', name: 'old', path: '/code/old' })
  })

  it('is not said gone while the server does not answer', async () => {
    await withStore((store) => store.setFolder({ bridgePath: '/code/shop' }))
    const from = server(['/code/shop'])
    from.state.up = false
    expect(await page(from).recall()).toBeUndefined()
  })

  it('is no path, so the browser has the handle of a picked folder to ask', async () => {
    await withStore((store) => store.setFolder('a handle'))
    expect(((await page(server([]), pickerAccess()).recall()) as Folder).name).toBe('picked')
  })
})
