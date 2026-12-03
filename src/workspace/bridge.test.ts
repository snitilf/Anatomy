import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgeFolder, bridgeFolderAccess, bridgeServer, bridgeToken, LINK_MESSAGE, STOPPED_MESSAGE, tokenInPage, type AskPath, type OpenPath } from './bridge'
import { FILES, FileTooLargeError, parkedFile, readLimit, versionOf, type Folder } from './folder'

const TOKEN = 'a'.repeat(64)

interface Call {
  url: URL
  method: string
  token: string | null
  body: string | undefined
}

/** A stand-in for the server: files by name, one root, and a log of every request. */
function fakeServer(files: Record<string, string> = {}, options: { sizes?: Record<string, number>; refuse?: number; code?: string | null } = {}) {
  const calls: Call[] = []
  const store = new Map(Object.entries(files))
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://127.0.0.1:1')
    const body = typeof init?.body === 'string' ? init.body : ''
    const headers = new Headers(init?.headers)
    calls.push({ url, method: init?.method ?? 'GET', token: headers.get('X-Anatomy-Bridge'), body: body === '' ? undefined : body })
    if (options.refuse) {
      if (options.code === null) return new Response('nope', { status: options.refuse })
      return json(options.refuse, { error: options.code ?? (options.refuse === 403 ? 'bad-token' : 'no-root') })
    }
    const name = url.searchParams.get('name') ?? ''
    if (url.pathname === '/__anatomy/bridge/open') {
      const path = (JSON.parse(body) as { path: string }).path
      if (path === '/gone') return json(404, { error: 'missing' })
      if (path === '/a-file') return json(400, { error: 'not-a-folder' })
      if (path === 'relative') return json(400, { error: 'not-absolute' })
      if (path === '/odd') return json(400, { error: 'bad-request' })
      return json(200, { root: 'r'.repeat(32), name: path.split('/').pop() })
    }
    if (init?.method === 'PUT') {
      store.set(name, body)
      return new Response(null, { status: 204 })
    }
    if (init?.method === 'DELETE') {
      store.delete(name)
      return new Response(null, { status: 204 })
    }
    const text = store.get(name)
    if (text === undefined) return json(404, { error: 'missing' })
    const size = options.sizes?.[name] ?? new TextEncoder().encode(text).length
    if (url.pathname.endsWith('/stat')) return json(200, { lastModified: 5, size })
    return new Response(text, { status: 200, headers: { 'X-Anatomy-Modified': '7' } })
  }) as typeof fetch
  return { fetcher, calls, store }
}

const folderOf = (server: ReturnType<typeof fakeServer>): Folder =>
  bridgeFolder(bridgeServer(TOKEN, server.fetcher), '/home/me/shop', { root: 'r'.repeat(32), name: 'shop' })

describe('bridgeToken', () => {
  it('reads the token from the meta tag, and is undefined without one', () => {
    const doc = document.implementation.createHTMLDocument('x')
    expect(bridgeToken(doc)).toBeUndefined()
    doc.head.innerHTML = `<meta name="anatomy-bridge" content="${TOKEN}">`
    expect(bridgeToken(doc)).toBe(TOKEN)
    doc.head.innerHTML = '<meta name="anatomy-bridge" content="">'
    expect(bridgeToken(doc)).toBeUndefined()
  })
})

describe('tokenInPage', () => {
  const page = (head: string) => `<!doctype html><html><head>${head}<title>x</title></head><body></body></html>`
  it('reads the token of a page the server served', () => {
    expect(tokenInPage(page(`<meta name="anatomy-bridge" content="${TOKEN}">`))).toBe(TOKEN)
    expect(tokenInPage(page(`<meta name="anatomy-bridge" content="${TOKEN}" />`))).toBe(TOKEN)
  })

  it('finds no token in a page without the tag, or with a token that is too short', () => {
    expect(tokenInPage(page(''))).toBeUndefined()
    expect(tokenInPage(page('<meta name="anatomy-bridge" content="abc123">'))).toBeUndefined()
    expect(tokenInPage('')).toBeUndefined()
  })

  it('takes the first of two tags', () => {
    expect(tokenInPage(page(`<meta name="anatomy-bridge" content="${TOKEN}"><meta name="anatomy-bridge" content="${'b'.repeat(64)}">`))).toBe(TOKEN)
  })
})

describe('the bridge folder', () => {
  it('is always allowed, and keeps the name of the folder', async () => {
    const folder = folderOf(fakeServer())
    expect(folder.name).toBe('shop')
    expect(await folder.permission(false)).toBe('granted')
    expect(await folder.permission(true)).toBe('granted')
  })

  it('stats a file with the token, the root and the name in the request', async () => {
    const server = fakeServer({ [FILES.layer]: '{}' })
    expect(await folderOf(server).stat(FILES.layer)).toEqual({ lastModified: 5, size: 2 })
    const call = server.calls[0]!
    expect(call.url.pathname).toBe('/__anatomy/bridge/stat')
    expect(call.url.searchParams.get('root')).toBe('r'.repeat(32))
    expect(call.url.searchParams.get('name')).toBe('layer.json')
    expect(call.token).toBe(TOKEN)
  })

  it('answers undefined for a file that is not there', async () => {
    const folder = folderOf(fakeServer())
    expect(await folder.stat(FILES.board)).toBeUndefined()
    expect(await folder.read(FILES.board)).toBeUndefined()
  })

  it('reads the text with the time the server reports', async () => {
    const server = fakeServer({ [FILES.board]: 'héllo' })
    expect(await folderOf(server).read(FILES.board)).toEqual({
      text: 'héllo',
      stamp: { lastModified: 7, size: 6 },
      version: await versionOf(new TextEncoder().encode('héllo')),
    })
    expect(server.calls.map((c) => c.url.pathname)).toEqual(['/__anatomy/bridge/stat', '/__anatomy/bridge/file'])
    expect(server.calls.every((c) => c.token === TOKEN)).toBe(true)
  })

  it('never fetches a file over its limit', async () => {
    const server = fakeServer({ [FILES.board]: '{}' }, { sizes: { [FILES.board]: readLimit(FILES.board) + 1 } })
    await expect(folderOf(server).read(FILES.board)).rejects.toBeInstanceOf(FileTooLargeError)
    expect(server.calls.map((c) => c.url.pathname)).toEqual(['/__anatomy/bridge/stat'])
  })

  it('writes the text with PUT and the token', async () => {
    const server = fakeServer()
    await folderOf(server).write('guide/ask.md', 'Ask first.')
    expect(server.store.get('guide/ask.md')).toBe('Ask first.')
    expect(server.calls[0]).toMatchObject({ method: 'PUT', token: TOKEN })
    expect(server.calls[0]!.url.searchParams.get('name')).toBe('guide/ask.md')
  })

  it.each([403, 404])('says the server stopped when a %s answer does not know the page, and neither does the page it serves', async (status) => {
    const folder = folderOf(fakeServer({ [FILES.layer]: '{}' }, { refuse: status }))
    await expect(folder.stat(FILES.layer)).rejects.toMatchObject({ kind: 'stopped', message: STOPPED_MESSAGE })
    await expect(folder.read(FILES.layer)).rejects.toMatchObject({ kind: 'stopped', message: STOPPED_MESSAGE })
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped', message: STOPPED_MESSAGE })
  })

  it('returns the version of the bytes it read and wrote, a byte order mark included', async () => {
    const server = fakeServer({ [FILES.layer]: '\uFEFF{}' })
    const folder = folderOf(server)
    expect(await folder.read(FILES.layer)).toMatchObject({ text: '{}', version: await versionOf(new TextEncoder().encode('\uFEFF{}')) })
    expect(await folder.write(FILES.layer, 'héllo')).toEqual({ version: await versionOf(new TextEncoder().encode('héllo')) })
  })

  it('asks the server to remove a parked layer, and refuses any other name by itself', async () => {
    const name = parkedFile('shop')
    const server = fakeServer({ [name]: 'notes', [FILES.layer]: '{}' })
    const folder = folderOf(server)
    const version = await versionOf(new TextEncoder().encode('notes'))
    await folder.remove(name, { ifVersion: version })
    expect(server.calls.map((c) => [c.method, c.url.pathname, c.url.searchParams.get('name')])).toEqual([['DELETE', '/__anatomy/bridge/file', name]])
    expect(server.calls[0]!.token).toBe(TOKEN)
    await expect(folder.remove(FILES.layer as never, { ifVersion: version })).rejects.toThrow(/refused/)
    expect([...server.store.keys()]).toEqual([FILES.layer])
  })

  it('says the folder could not be written when the server does not remove', async () => {
    const folder = folderOf(fakeServer({}, { refuse: 405, code: null }))
    const version = await versionOf(new TextEncoder().encode('notes'))
    await expect(folder.remove(parkedFile('shop'), { ifVersion: version })).rejects.toMatchObject({
      kind: 'folder',
      message: 'Anatomy could not write to the folder.',
    })
  })

  it("takes an answer that is not the bridge's as a server that stopped", async () => {
    const folder = folderOf(fakeServer({ [FILES.layer]: '{}' }, { refuse: 403, code: null }))
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped' })
  })

  it('says a refused link is a link, not a restart', async () => {
    const folder = folderOf(fakeServer({ [FILES.layer]: '{}' }, { refuse: 403, code: 'forbidden' }))
    for (const failing of [folder.stat(FILES.layer), folder.read(FILES.layer), folder.write(FILES.layer, '{}')]) {
      await expect(failing).rejects.toMatchObject({ kind: 'folder', message: LINK_MESSAGE })
    }
  })

  it.each([
    [403, 'read-only'],
    [413, 'too-large'],
    [500, 'io'],
    [404, 'not-found'],
  ])('keeps a %s %s answer a plain folder error', async (status, code) => {
    const folder = folderOf(fakeServer({ [FILES.layer]: '{}' }, { refuse: status, code }))
    const error = await folder.write(FILES.layer, '{}').catch((e: unknown) => e)
    expect(error).toMatchObject({ kind: 'folder', message: 'Anatomy could not write to the folder.' })
  })
})

/** A server that stops and starts again. Each run has its own token and its own root ids, as the real one has. */
function restartableServer() {
  const state = {
    up: true,
    token: TOKEN,
    root: 'r'.repeat(32),
    /** The page it serves at any path that is not the bridge. Undefined is the page with the token. */
    page: undefined as (() => Response) | undefined,
    /** Set to refuse every stat, read and write, whatever the token is. */
    refuse: false,
    /** The error code of open. */
    openFails: undefined as [number, string] | undefined,
  }
  const calls: Call[] = []
  const store = new Map<string, string>()
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://127.0.0.1:1')
    const body = typeof init?.body === 'string' ? init.body : ''
    const token = new Headers(init?.headers).get('X-Anatomy-Bridge')
    calls.push({ url, method: init?.method ?? 'GET', token, body: body === '' ? undefined : body })
    if (!state.up) throw new TypeError('Failed to fetch')
    if (!url.pathname.startsWith('/__anatomy/bridge')) {
      if (state.page) return state.page()
      const html = `<!doctype html><head><meta name="anatomy-bridge" content="${state.token}"></head>`
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    }
    if (token !== state.token) return json(403, { error: 'bad-token' })
    if (url.pathname.endsWith('/open')) {
      if (state.openFails) return json(state.openFails[0], { error: state.openFails[1] })
      return json(200, { root: state.root, name: 'shop' })
    }
    if (state.refuse || url.searchParams.get('root') !== state.root) return json(404, { error: 'no-root' })
    const name = url.searchParams.get('name') ?? ''
    if (init?.method === 'PUT') {
      store.set(name, body)
      return new Response(null, { status: 204 })
    }
    const text = store.get(name)
    if (text === undefined) return json(404, { error: 'missing' })
    if (url.pathname.endsWith('/stat')) return json(200, { lastModified: 5, size: text.length })
    return new Response(text, { status: 200 })
  }) as typeof fetch
  const restart = () => {
    state.up = true
    state.token = 'b'.repeat(64)
    state.root = 's'.repeat(32)
  }
  const events = { stopped: vi.fn(), back: vi.fn() }
  const access = (path = '/home/me/shop') =>
    bridgeFolderAccess(
      TOKEN,
      async (open) => {
        const folder = await open(path)
        return typeof folder === 'string' ? undefined : folder
      },
      fetcher,
      events,
      () => '/app/',
    )
  const opened = async () => {
    const folder = (await access().pick())!
    calls.length = 0
    return folder
  }
  return { state, calls, store, restart, events, opened, fetcher }
}

const pathOf = (call: Call) => `${call.method} ${call.url.pathname.replace('/__anatomy/bridge', 'bridge')}`

describe('a server that restarts', () => {
  it('reads the new token in its own page, opens the path again and repeats the write, with no event', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.restart()
    await folder.write(FILES.layer, '{"a":1}')
    expect(server.store.get(FILES.layer)).toBe('{"a":1}')
    expect(server.calls.map(pathOf)).toEqual(['PUT bridge/file', 'GET /app/', 'POST bridge/open', 'PUT bridge/file'])
    expect(server.calls[2]).toMatchObject({ token: 'b'.repeat(64), body: JSON.stringify({ path: '/home/me/shop' }) })
    expect(server.calls[3]!.token).toBe('b'.repeat(64))
    expect(server.calls[3]!.url.searchParams.get('root')).toBe('s'.repeat(32))
    // The next call needs no join.
    await folder.write(FILES.layer, '{"a":2}')
    expect(server.calls).toHaveLength(5)
    expect(server.events.stopped).not.toHaveBeenCalled()
    expect(server.events.back).not.toHaveBeenCalled()
  })

  it('opens the path again when the server dropped the root and kept the token', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.store.set(FILES.layer, '{}')
    server.state.root = 't'.repeat(32)
    expect(await folder.read(FILES.layer)).toMatchObject({ text: '{}' })
    expect(server.calls.map(pathOf)).toEqual(['GET bridge/stat', 'GET /app/', 'POST bridge/open', 'GET bridge/stat', 'GET bridge/file'])
    expect(server.events.stopped).not.toHaveBeenCalled()
  })

  it('tells the page once that the server stopped, however many calls fail', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.state.up = false
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped', message: STOPPED_MESSAGE })
    await expect(folder.stat(FILES.layer)).rejects.toMatchObject({ kind: 'stopped' })
    await expect(folder.read(FILES.layer)).rejects.toMatchObject({ kind: 'stopped' })
    expect(server.events.stopped).toHaveBeenCalledTimes(1)
    expect(server.events.back).not.toHaveBeenCalled()
  })

  it('makes one request for each call while the server is stopped', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.state.up = false
    await expect(folder.stat(FILES.board)).rejects.toMatchObject({ kind: 'stopped' })
    server.calls.length = 0
    await expect(folder.stat(FILES.board)).rejects.toMatchObject({ kind: 'stopped' })
    expect(server.calls.map(pathOf)).toEqual(['GET /app/'])
  })

  it('makes one probe for two calls that fail together', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.restart()
    await Promise.all([folder.write(FILES.layer, '{}'), folder.write(FILES.feedback, '{}')])
    expect(server.calls.map(pathOf).filter((p) => p === 'GET /app/')).toHaveLength(1)
    expect([...server.store.keys()].sort()).toEqual([FILES.feedback, FILES.layer].sort())
  })

  it('joins the new run on the next stat, and tells the page once that the server is back', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.store.set(FILES.board, '{}')
    server.state.up = false
    await expect(folder.stat(FILES.board)).rejects.toMatchObject({ kind: 'stopped' })
    server.restart()
    expect(await folder.stat(FILES.board)).toEqual({ lastModified: 5, size: 2 })
    await folder.stat(FILES.board)
    expect(server.events.back).toHaveBeenCalledTimes(1)
    expect(server.events.stopped).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a page with no token', () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } })],
    [
      'a file that is not a page',
      () => new Response(`<meta name="anatomy-bridge" content="${TOKEN}">`, { status: 200, headers: { 'Content-Type': 'text/plain' } }),
    ],
    ['an error', () => new Response(`<meta name="anatomy-bridge" content="${TOKEN}">`, { status: 500, headers: { 'Content-Type': 'text/html' } })],
  ])('takes another app on the port, which answers with %s, as stopped', async (_, page) => {
    const server = restartableServer()
    const folder = await server.opened()
    server.restart()
    server.state.page = page
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped' })
    expect(server.calls.map(pathOf)).toEqual(['PUT bridge/file', 'GET /app/'])
    expect(server.events.stopped).toHaveBeenCalledTimes(1)
  })

  it('never tries a third time when the repeat is refused again', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.restart()
    server.state.refuse = true
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped' })
    expect(server.calls.map(pathOf)).toEqual(['PUT bridge/file', 'GET /app/', 'POST bridge/open', 'PUT bridge/file'])
    server.calls.length = 0
    // While it is down, a call joins first and has no repeat left.
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped' })
    expect(server.calls.map(pathOf)).toEqual(['GET /app/', 'POST bridge/open', 'PUT bridge/file'])
    expect(server.events.stopped).toHaveBeenCalledTimes(1)
    expect(server.events.back).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'missing'],
    [400, 'not-a-folder'],
  ])('says the folder failed when open answers %s %s after the restart', async (status, code) => {
    const server = restartableServer()
    const folder = await server.opened()
    server.restart()
    server.state.openFails = [status, code]
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'folder', message: 'Anatomy could not write to the folder.' })
    await expect(folder.stat(FILES.layer)).rejects.toMatchObject({ kind: 'folder', message: 'Anatomy could not read the folder.' })
    expect(server.events.stopped).not.toHaveBeenCalled()
  })

  it('says stopped when open fails in any other way', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    server.restart()
    server.state.openFails = [500, 'io']
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped' })
  })

  it('opens a typed path after a restart, and says stopped when nothing answers', async () => {
    const server = restartableServer()
    const answers: unknown[] = []
    const access = bridgeFolderAccess(
      TOKEN,
      async (open) => {
        answers.push(await open('/home/me/shop'))
        return undefined
      },
      server.fetcher,
      server.events,
      () => '/app/',
    )
    server.restart()
    await access.pick()
    expect(answers[0]).toMatchObject({ name: 'shop' })
    expect(server.calls.map(pathOf)).toEqual(['POST bridge/open', 'GET /app/', 'POST bridge/open'])
    server.state.up = false
    await access.pick()
    expect(answers[1]).toBe('stopped')
    expect(server.events.stopped).toHaveBeenCalledTimes(1)
  })
})

const never: AskPath = async () => undefined

describe('the bridge folder access', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
  })

  it('pick hands the opener to the dialog and returns what the dialog returns', async () => {
    const server = fakeServer()
    let seen: OpenPath | undefined
    const access = bridgeFolderAccess(
      TOKEN,
      async (open) => {
        seen = open
        const result = await open('/home/me/shop')
        return typeof result === 'string' ? undefined : result
      },
      server.fetcher,
    )
    const folder = await access.pick()
    expect(folder?.name).toBe('shop')
    expect(seen).toBeTypeOf('function')
    expect(server.calls[0]).toMatchObject({ method: 'POST', token: TOKEN, body: JSON.stringify({ path: '/home/me/shop' }) })
  })

  it.each([
    ['/gone', 'missing'],
    ['/a-file', 'not-a-folder'],
    ['relative', 'not-absolute'],
    ['/odd', 'missing'],
  ])('reports %s as %s', async (path, failure) => {
    const open = bridgeFolderAccess(
      TOKEN,
      async (ask) => {
        expect(await ask(path)).toBe(failure)
        return undefined
      },
      fakeServer().fetcher,
    )
    await open.pick()
  })

  it('reports a refused token or a server that no longer answers as stopped', async () => {
    for (const fetcher of [fakeServer({}, { refuse: 403 }).fetcher, (async () => Promise.reject(new TypeError('offline'))) as typeof fetch]) {
      await bridgeFolderAccess(
        TOKEN,
        async (ask) => {
          expect(await ask('/home/me/shop')).toBe('stopped')
          return undefined
        },
        fetcher,
      ).pick()
    }
  })

  it('remembers the typed path and opens it again', async () => {
    const server = fakeServer()
    const ask: AskPath = async (open) => {
      const result = await open('~/code/shop')
      return typeof result === 'string' ? undefined : result
    }
    const first = bridgeFolderAccess(TOKEN, ask, server.fetcher)
    expect(await first.recall()).toBeUndefined()
    await first.remember(await first.pick())
    server.calls.length = 0
    // A new access, as after a reload, finds the same path.
    const recalled = await bridgeFolderAccess(TOKEN, never, server.fetcher).recall()
    expect(recalled?.name).toBe('shop')
    expect(server.calls.map((c) => c.body)).toEqual([JSON.stringify({ path: '~/code/shop' })])
  })

  it('recalls nothing when the folder is gone or nothing was remembered', async () => {
    const server = fakeServer()
    const first = bridgeFolderAccess(
      TOKEN,
      async (open) => {
        const result = await open('/gone/shop')
        return typeof result === 'string' ? undefined : result
      },
      server.fetcher,
    )
    expect(await first.recall()).toBeUndefined()
    const other = bridgeFolderAccess(
      TOKEN,
      async (open) => {
        const result = await open('/home/me/shop')
        return typeof result === 'string' ? undefined : result
      },
      server.fetcher,
    )
    await other.remember(await other.pick())
    const gone = fakeServer({}, { refuse: 403 })
    expect(await bridgeFolderAccess(TOKEN, never, gone.fetcher).recall()).toBeUndefined()
  })

  it('forgets the folder when remember gets undefined', async () => {
    const server = fakeServer()
    const access = bridgeFolderAccess(
      TOKEN,
      async (open) => {
        const result = await open('/home/me/shop')
        return typeof result === 'string' ? undefined : result
      },
      server.fetcher,
    )
    await access.remember(await access.pick())
    await access.remember(undefined)
    expect(await access.recall()).toBeUndefined()
  })
})
