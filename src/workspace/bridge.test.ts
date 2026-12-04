import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgeFolder, bridgeFolderAccess, bridgeServer, bridgeToken, LINK_MESSAGE, STOPPED_MESSAGE, tokenInPage, type AskPath, type OpenPath } from './bridge'
import { idleCounter } from '../../scripts/release/lifecycle.mjs'
import { copyFile, FileChangedError, FILES, FileTooLargeError, parkedFile, readLimit, versionOf, versionOfText, type FileVersion, type Folder } from './folder'

const TOKEN = 'a'.repeat(64)
const MINE = await versionOfText('mine')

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
      if (path === '/locked/x') return json(403, { error: 'denied' })
      // A server that writes the path out tells it, and one that is older does not.
      if (path === '~/shop') return json(200, { root: 'r'.repeat(32), name: 'shop', path: '/home/me/shop' })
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
    /** What open tells about the folder on disk. A server of 0.2.0 tells nothing. */
    folder: undefined as string | undefined,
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
      return json(200, { root: state.root, name: 'shop', folder: state.folder })
    }
    if (state.refuse || url.searchParams.get('root') !== state.root) return json(404, { error: 'no-root' })
    if (url.pathname.endsWith('/copies')) return json(200, { copies: [KEPT_COPY] })
    if (url.pathname.endsWith('/copy')) return new Response('{"kept":1}', { status: 200 })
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

/** The one safety copy that a server that restarts keeps. */
const KEPT_COPY = { id: 'c'.repeat(32), folder: '/home/me/shop', here: true, savedAt: '2026-01-02T10:00:00.000Z', items: 1 }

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

  it('writes nothing when its path is another folder by then, and writes again when the path is the first one', async () => {
    const server = restartableServer()
    server.state.folder = 'a'.repeat(64)
    const folder = await server.opened()
    server.state.up = false
    await expect(folder.write(FILES.layer, '{"a":1}')).rejects.toMatchObject({ kind: 'stopped' })
    server.restart()
    server.state.folder = 'b'.repeat(64)
    for (let tries = 0; tries < 2; tries++) {
      await expect(folder.write(FILES.layer, '{"a":1}')).rejects.toMatchObject({ kind: 'folder', message: 'Anatomy could not write to the folder.' })
      await expect(folder.stat(FILES.layer)).rejects.toMatchObject({ kind: 'folder', message: 'Anatomy could not read the folder.' })
      await expect(folder.remove(parkedFile('shop'), { ifVersion: MINE })).rejects.toMatchObject({ kind: 'folder' })
    }
    expect(server.store.size).toBe(0)
    expect(server.calls.some((call) => call.method !== 'GET' && call.url.searchParams.get('root') === 's'.repeat(32))).toBe(false)
    // The server runs, so the page does not say that it stopped.
    expect(server.events.back).toHaveBeenCalledOnce()
    server.state.folder = 'a'.repeat(64)
    await folder.write(FILES.layer, '{"a":1}')
    expect(server.store.get(FILES.layer)).toBe('{"a":1}')
  })

  it('compares the folder too when the server dropped the root', async () => {
    const server = restartableServer()
    server.state.folder = 'a'.repeat(64)
    const folder = await server.opened()
    Object.assign(server.state, { root: 't'.repeat(32), folder: 'b'.repeat(64) })
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'folder' })
    expect(server.store.size).toBe(0)
  })

  it('keeps the first folder it was told about, across servers of 0.2.0 that tell none', async () => {
    const server = restartableServer()
    const folder = await server.opened()
    const next = async (root: string, told: string | undefined) => {
      Object.assign(server.state, { root: root.repeat(32), folder: told })
      await folder.write(FILES.layer, '{}')
    }
    await next('1', 'a'.repeat(64))
    await next('2', undefined)
    await next('3', 'a'.repeat(64))
    await expect(next('4', 'b'.repeat(64))).rejects.toMatchObject({ kind: 'folder' })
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

/**
 * A server that checks versions, as the real one does, and can be one of 0.2.0, which does not. Each `restart` is a new run.
 * `lose` makes the answer of the next `PUT` or `DELETE` get lost after the server has done it.
 */
function versionedServer(start: Record<string, string> = {}) {
  const state = { old: false, token: TOKEN, root: 'r'.repeat(32), lose: false }
  const store = new Map(Object.entries(start))
  const log: string[] = []
  const json = (status: number, value: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers })
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input as string, 'http://127.0.0.1:1')
    const headers = new Headers(init?.headers)
    const method = init?.method ?? 'GET'
    if (!url.pathname.startsWith('/__anatomy/bridge')) {
      return new Response(`<meta name="anatomy-bridge" content="${state.token}">`, { headers: { 'Content-Type': 'text/html' } })
    }
    const named = headers.get('X-Anatomy-If-Version')
    log.push([method, url.pathname.slice('/__anatomy/bridge/'.length), ...(named === null ? [] : [named])].join(' '))
    if (headers.get('X-Anatomy-Bridge') !== state.token) return json(403, { error: 'bad-token' })
    if (url.pathname.endsWith('/open')) return json(200, { root: state.root, name: 'shop' })
    if (url.searchParams.get('root') !== state.root) return json(404, { error: 'no-root' })
    const name = url.searchParams.get('name')!
    const text = store.get(name)
    const found = text === undefined ? 'none' : await versionOfText(text)
    const told = (version: string): Record<string, string> => (state.old ? {} : { 'X-Anatomy-Version': version })
    if (method === 'GET') {
      if (text === undefined) return json(404, { error: 'missing' })
      if (url.pathname.endsWith('/stat')) return json(200, { lastModified: 5, size: text.length })
      return new Response(text, { headers: told(found) })
    }
    if (method === 'DELETE' && state.old) return new Response(null, { status: 405 })
    if (!state.old && named !== null && named !== found && !(method === 'DELETE' && found === 'none')) return json(412, { error: 'changed', version: found })
    if (method === 'DELETE') store.delete(name)
    else store.set(name, init?.body as string)
    if (state.lose) {
      state.lose = false
      throw new TypeError('Failed to fetch')
    }
    return new Response(null, { status: 204, headers: method === 'PUT' ? told(await versionOfText(init?.body as string)) : {} })
  }) as typeof fetch
  const restart = (old: boolean) => Object.assign(state, { old, token: 'b'.repeat(64), root: 's'.repeat(32) })
  const folder = bridgeFolder(
    bridgeServer(TOKEN, fetcher, undefined, () => '/'),
    '/home/me/shop',
    { root: state.root, name: 'shop' },
  )
  return { state, store, log, restart, folder }
}

describe('the version of a file through the bridge', () => {
  const changed = async (write: Promise<unknown>) => {
    const error = await write.then(
      () => undefined,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(FileChangedError)
    return (error as FileChangedError).actual
  }

  /** A server that answers every read with `{}` and every write and removal as told. */
  const answering = (write: () => Response, read: HeadersInit = {}) => {
    const methods: string[] = []
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = input as string
      methods.push(init?.method ?? 'GET')
      if (path.includes('/stat')) return new Response('{"lastModified":5,"size":2}')
      if (init?.method === 'PUT' || init?.method === 'DELETE') return write()
      if (path.includes('/file')) return new Response('{}', { headers: read })
      return new Response('<!doctype html><title>Another app</title>', { headers: { 'Content-Type': 'text/html' } })
    }) as typeof fetch
    return {
      folder: bridgeFolder(
        bridgeServer(TOKEN, fetcher, undefined, () => '/'),
        '/shop',
        { root: 'r', name: 'shop' },
      ),
      methods,
    }
  }
  const saved = (version?: string) => () => new Response(null, { status: 204, headers: version === undefined ? {} : { 'X-Anatomy-Version': version } })

  it('takes the version that the server told, for a read and for a write', async () => {
    const told = 'c'.repeat(64)
    const { folder } = answering(saved(await versionOfText('text')), { 'X-Anatomy-Version': told })
    expect((await folder.read(FILES.layer))!.version).toBe(told)
    expect(await folder.write(FILES.layer, 'text')).toEqual({ version: await versionOfText('text') })
  })

  it.each(['', 'none', 'c'.repeat(63), 'C'.repeat(64)])('computes the version of a read itself when the server tells %j', async (told) => {
    const { folder } = answering(saved(), { 'X-Anatomy-Version': told })
    expect((await folder.read(FILES.layer))!.version).toBe(await versionOfText('{}'))
  })

  it.each<[string, () => Response]>([
    ['a page of another app', () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } })],
    ['200 and the right version', () => new Response('', { status: 200, headers: { 'X-Anatomy-Version': MINE } })],
    ['201', () => new Response('', { status: 201 })],
    ['the version of another text', saved('d'.repeat(64))],
    ['a version that is not one', saved('none')],
    ['an empty version', saved('')],
  ])('never takes %s as a write that worked', async (_, answer) => {
    const text = 'mine'
    const copy = copyFile(MINE)
    for (const write of [
      (folder: Folder) => folder.write(FILES.layer, text),
      (folder: Folder) => folder.write(copy, text),
      async (folder: Folder) => folder.write(FILES.layer, text, { ifVersion: await versionOfText('{}') }),
    ]) {
      await expect(write(answering(answer).folder)).rejects.toMatchObject({ kind: 'stopped' })
    }
  })

  it('never takes another 2xx answer as a removal that worked', async () => {
    for (const status of [200, 201, 202]) {
      const { folder } = answering(() => new Response('', { status }))
      await expect(folder.remove(parkedFile('shop'), { ifVersion: 'a'.repeat(64) as FileVersion }), String(status)).rejects.toMatchObject({ kind: 'stopped' })
    }
  })

  it('needs the version from a server that told one before', async () => {
    const { folder } = answering(saved(), { 'X-Anatomy-Version': 'c'.repeat(64) })
    await folder.read(FILES.layer)
    await expect(folder.write(FILES.layer, 'mine')).rejects.toMatchObject({ kind: 'stopped' })
  })

  it.each([
    [500, 'io'],
    [413, 'too-large'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [400, 'bad-name'],
  ])('writes nothing on a server of 0.2.0 when the look at the file fails with %s %s', async (status, code) => {
    for (const ifVersion of [null, await versionOfText('{}')]) {
      const methods: string[] = []
      const fetcher = (async (_: RequestInfo | URL, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET')
        return init?.method === 'PUT' ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ error: code }), { status })
      }) as typeof fetch
      const folder = bridgeFolder(
        bridgeServer(TOKEN, fetcher, undefined, () => '/'),
        '/shop',
        { root: 'r', name: 'shop' },
      )
      await expect(folder.write(FILES.layer, 'mine', { ifVersion })).rejects.toMatchObject({ kind: 'folder' })
      expect(methods).toEqual(['GET'])
    }
  })

  it('names the version it replaces, and none for a file that must not be there', async () => {
    const { folder, log } = versionedServer({ [FILES.layer]: 'one' })
    const { version } = (await folder.read(FILES.layer))!
    await folder.write(FILES.layer, 'two', { ifVersion: version })
    await folder.write(FILES.feedback, 'f', { ifVersion: null })
    await folder.write(FILES.feedback, 'g')
    expect(log.filter((line) => line.startsWith('PUT'))).toEqual([`PUT file ${version}`, 'PUT file none', 'PUT file'])
  })

  it('rejects with the version on disk when the file changed, and with null when it is gone', async () => {
    const { folder, store } = versionedServer({ [FILES.layer]: 'one' })
    const { version } = (await folder.read(FILES.layer))!
    store.set(FILES.layer, 'theirs')
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: version }))).toBe(await versionOfText('theirs'))
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: null }))).toBe(await versionOfText('theirs'))
    expect(store.get(FILES.layer)).toBe('theirs')
    store.delete(FILES.layer)
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: version }))).toBeNull()
  })

  it.each([
    ['another code', { error: 'other', version: 'a'.repeat(64) }],
    ['no version', { error: 'changed' }],
    ['a version that is not one', { error: 'changed', version: 'x' }],
    ['no JSON', undefined],
  ])('takes a 412 with %s as a folder that could not be written', async (_, body) => {
    const fetcher = (async () => new Response(body ? JSON.stringify(body) : 'nope', { status: 412 })) as typeof fetch
    const folder = bridgeFolder(bridgeServer(TOKEN, fetcher), '/shop', { root: 'r', name: 'shop' })
    await expect(folder.remove(parkedFile('shop'), { ifVersion: 'a'.repeat(64) as FileVersion })).rejects.toMatchObject({ kind: 'folder' })
  })

  it('removes a parked layer only when it is the named version', async () => {
    const name = parkedFile('shop')
    const { folder, store, log } = versionedServer({ [name]: 'notes' })
    expect(await changed(folder.remove(name, { ifVersion: await versionOfText('other') }))).toBe(await versionOfText('notes'))
    expect(store.has(name)).toBe(true)
    await folder.remove(name, { ifVersion: await versionOfText('notes') })
    expect(store.has(name)).toBe(false)
    await folder.remove(name, { ifVersion: await versionOfText('notes') })
    expect(log[1]).toBe(`DELETE file ${await versionOfText('notes')}`)
  })

  it('joins a server that restarted, and names the same version again', async () => {
    const { folder, store, log, restart } = versionedServer({ [FILES.layer]: 'one', [parkedFile('shop')]: 'notes' })
    const { version } = (await folder.read(FILES.layer))!
    restart(false)
    store.set(FILES.layer, 'theirs')
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: version }))).toBe(await versionOfText('theirs'))
    expect(store.get(FILES.layer)).toBe('theirs')
    await folder.remove(parkedFile('shop'), { ifVersion: await versionOfText('notes') })
    expect(store.has(parkedFile('shop'))).toBe(false)
    expect(log.filter((line) => line.startsWith('PUT'))[0]).toBe(`PUT file ${version}`)
  })

  it('tells by the version on disk that its own text is there, when the answer to the write was lost', async () => {
    const { folder, state, store } = versionedServer({ [FILES.layer]: 'one' })
    const { version } = (await folder.read(FILES.layer))!
    state.lose = true
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: version }))).toBe(await versionOfText('mine'))
    expect(store.get(FILES.layer)).toBe('mine')
  })

  it('takes a lost answer to a removal as done', async () => {
    const name = parkedFile('shop')
    const { folder, state, store } = versionedServer({ [name]: 'notes' })
    state.lose = true
    await folder.remove(name, { ifVersion: await versionOfText('notes') })
    expect(store.has(name)).toBe(false)
  })

  it('compares the file itself for a server of 0.2.0, which checks nothing', async () => {
    const { folder, state, store } = versionedServer({ [FILES.layer]: 'one' })
    state.old = true
    const { version } = (await folder.read(FILES.layer))!
    expect(version).toBe(await versionOfText('one'))
    expect(await folder.write(FILES.layer, 'two', { ifVersion: version })).toEqual({ version: await versionOfText('two') })
    store.set(FILES.layer, 'theirs')
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: await versionOfText('two') }))).toBe(await versionOfText('theirs'))
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: null }))).toBe(await versionOfText('theirs'))
    expect(store.get(FILES.layer)).toBe('theirs')
    store.delete(FILES.layer)
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: version }))).toBeNull()
    expect(store.has(FILES.layer)).toBe(false)
    await folder.write(FILES.layer, 'mine', { ifVersion: null })
    expect(store.get(FILES.layer)).toBe('mine')
  })

  it('compares the file itself when the server becomes one of 0.2.0 between the read and the write', async () => {
    const { folder, store, restart } = versionedServer({ [FILES.layer]: 'one' })
    const { version } = (await folder.read(FILES.layer))!
    restart(true)
    store.set(FILES.layer, 'theirs')
    expect(await changed(folder.write(FILES.layer, 'mine', { ifVersion: version }))).toBe(await versionOfText('theirs'))
    expect(store.get(FILES.layer)).toBe('theirs')
  })

  it('asks a server that checks for nothing more than the write', async () => {
    const { folder, log } = versionedServer({ [FILES.layer]: 'one' })
    const { version } = (await folder.read(FILES.layer))!
    log.length = 0
    await folder.write(FILES.layer, 'two', { ifVersion: version })
    expect(log).toEqual([`PUT file ${version}`])
  })

  it('keeps a parked layer when a server of 0.2.0 cannot remove it', async () => {
    const name = parkedFile('shop')
    const { folder, state, store } = versionedServer({ [name]: 'notes' })
    state.old = true
    await expect(folder.remove(name, { ifVersion: await versionOfText('notes') })).rejects.toMatchObject({ kind: 'folder' })
    expect(store.get(name)).toBe('notes')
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
    ['/locked/x', 'denied'],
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

  it.each([
    [500, 'io'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [413, 'too-large'],
  ])('reports a path that the server cannot open (%s %s) as missing, not as a server that stopped', async (status, code) => {
    const events = { stopped: vi.fn(), back: vi.fn() }
    const answers: unknown[] = []
    const ask: AskPath = async (open) => {
      answers.push(await open('/home/me/shop'))
      return undefined
    }
    await bridgeFolderAccess(TOKEN, ask, fakeServer({}, { refuse: status, code }).fetcher, events).pick()
    expect(answers).toEqual(['missing'])
    expect(events.stopped).not.toHaveBeenCalled()
  })

  it('keeps the path that the server wrote out, else the typed path without its trailing separators', async () => {
    const paths: (string | undefined)[] = []
    const ask: AskPath = async (open) => {
      for (const typed of ['~/shop', '/home/me/shop/', '/home/me/shop//', '/', 'C:\\work\\shop\\']) {
        const found = await open(typed)
        paths.push(typeof found === 'string' ? found : found.path)
      }
      return undefined
    }
    await bridgeFolderAccess(TOKEN, ask, fakeServer().fetcher).pick()
    expect(paths).toEqual(['/home/me/shop', '/home/me/shop', '/home/me/shop', '/', 'C:\\work\\shop'])
  })

  it("reports an answer that is not the bridge's as stopped", async () => {
    const answers: unknown[] = []
    const ask: AskPath = async (open) => {
      answers.push(await open('/home/me/shop'))
      return undefined
    }
    await bridgeFolderAccess(TOKEN, ask, fakeServer({}, { refuse: 500, code: null }).fetcher).pick()
    expect(answers).toEqual(['stopped'])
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

describe('the ping that keeps a background server alive', () => {
  const access = (fetcher: typeof fetch, events = { stopped: vi.fn(), back: vi.fn() }) =>
    Object.assign(
      bridgeFolderAccess(
        TOKEN,
        async (open) => {
          const folder = await open('/home/me/shop')
          return typeof folder === 'string' ? undefined : folder
        },
        fetcher,
        events,
        () => '/app/',
      ),
      { events },
    )

  it('is one request with the token, for no file and no folder', async () => {
    const server = fakeServer()
    await access(server.fetcher).ping()
    expect(server.calls).toEqual([{ url: new URL('http://127.0.0.1:1/__anatomy/bridge'), method: 'GET', token: TOKEN, body: undefined }])
  })

  it.each([
    ['does not answer', (async () => Promise.reject(new TypeError('refused'))) as typeof fetch],
    ['restarted', fakeServer({}, { refuse: 403 }).fetcher],
    ['is another program', (async () => new Response('hello', { status: 200 })) as typeof fetch],
  ])('says nothing when the server %s, and the next ping is one request again', async (_name, fetcher) => {
    const seen = vi.fn(fetcher)
    const { ping, events } = access(seen)
    await ping()
    await ping()
    expect(seen).toHaveBeenCalledTimes(2)
    expect(events.stopped).not.toHaveBeenCalled()
    expect(events.back).not.toHaveBeenCalled()
  })

  it('leaves a failed save failed: it does not say that the server is back', async () => {
    const server = restartableServer()
    const bridge = access(server.fetcher)
    const folder = (await bridge.pick())!
    server.state.up = false
    await expect(folder.write(FILES.layer, '{}')).rejects.toMatchObject({ kind: 'stopped' })
    expect(bridge.events.stopped).toHaveBeenCalledOnce()
    server.restart()
    server.calls.length = 0
    await bridge.ping()
    // A page with no folder open has nothing else that asks, so the ping goes out also after a known stop.
    expect(server.calls.map(pathOf)).toEqual(['GET bridge'])
    expect(bridge.events.back).not.toHaveBeenCalled()
    await folder.write(FILES.layer, '{}')
    expect(bridge.events.back).toHaveBeenCalledOnce()
    await bridge.ping()
    expect(server.calls.at(-1)).toMatchObject({ token: 'b'.repeat(64) })
  })

  it('gives up before the next one goes out, so a server that hangs holds at most one request', async () => {
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    try {
      const hangs = ((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('x', 'TimeoutError')))
        })) as typeof fetch
      const { ping, events } = access(hangs)
      const sent = ping()
      expect(timeout.mock.lastCall?.[0]).toBeLessThan(30_000)
      limit.abort()
      await sent
      expect(events.stopped).not.toHaveBeenCalled()
    } finally {
      timeout.mockRestore()
    }
  })

  it('keeps the server of a hidden tab, whose timers run once a minute, and not the one of a frozen tab', () => {
    /** Seconds until the server stops, when a request comes every `every` seconds. */
    const stopsAfter = (every: number) => {
      const idle = idleCounter()
      for (let second = 1; second <= 3600; second++) {
        if (second % every === 0) idle.seen()
        if (second % 30 === 0 && idle.tick()) return second
      }
      return undefined
    }
    expect(stopsAfter(30)).toBeUndefined()
    expect(stopsAfter(60)).toBeUndefined()
    // Timers that run 4 times less often than in a hidden tab still hold.
    expect(stopsAfter(240)).toBeUndefined()
    expect(stopsAfter(Infinity)).toBe(300)
  })
})

describe('a launch ticket', () => {
  const answers = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch

  it('is sent once with the token, and gives the path as the server tells it', async () => {
    const calls: [unknown, RequestInit | undefined][] = []
    const fetcher = (async (input: unknown, init?: RequestInit) => {
      calls.push([input, init])
      return new Response(JSON.stringify({ path: '/code/shop ' }))
    }) as typeof fetch
    expect(await bridgeFolderAccess(TOKEN, never, fetcher).claim('t'.repeat(32))).toBe('/code/shop ')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject(['/__anatomy/bridge/ticket', { method: 'POST', body: JSON.stringify({ ticket: 't'.repeat(32) }) }])
    expect(new Headers(calls[0]![1]!.headers).get('X-Anatomy-Bridge')).toBe(TOKEN)
  })

  it.each([
    [404, { error: 'no-ticket' }],
    [400, { error: 'bad-request' }],
    [404, { error: 'not-found' }],
    [200, { root: 'x' }],
  ])('names no folder when the server answers %s %j', async (status, body) => {
    expect(await bridgeFolderAccess(TOKEN, never, answers(status, body)).claim('t'.repeat(32))).toBeUndefined()
  })

  it('throws when the server does not answer', async () => {
    const down = (async () => Promise.reject(new TypeError('refused'))) as typeof fetch
    await expect(bridgeFolderAccess(TOKEN, never, down).claim('t'.repeat(32))).rejects.toMatchObject({ kind: 'stopped' })
  })
})

describe('the safety copies of a bridge folder', () => {
  const ROOT = 'r'.repeat(32)
  const ID = 'c'.repeat(32)
  const listed = { id: ID, folder: '/home/me/shop-main', here: false, savedAt: '2026-01-02T10:00:00.000Z', items: 3 }

  /** A server that answers the two requests of the copies, and logs each one. */
  function copiesServer(answer: (url: URL) => Response | Promise<Response>) {
    const calls: { url: URL; init: RequestInit | undefined }[] = []
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://127.0.0.1:1')
      calls.push({ url, init })
      return answer(url)
    }) as typeof fetch
    const folder = bridgeFolder(bridgeServer(TOKEN, fetcher), '/home/me/shop', { root: ROOT, name: 'shop' })
    return { calls, copies: folder.copies! }
  }
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

  it('lists the copies of a board with the token, the root and the board', async () => {
    const { calls, copies } = copiesServer(() => json(200, { copies: [listed] }))
    expect(await copies.list('refund-approval')).toEqual([{ ...listed, savedAt: new Date(listed.savedAt) }])
    expect(calls).toHaveLength(1)
    const { url, init } = calls[0]!
    expect(url.pathname).toBe('/__anatomy/bridge/copies')
    expect([...url.searchParams]).toEqual([
      ['root', ROOT],
      ['board', 'refund-approval'],
    ])
    expect(init?.method ?? 'GET').toBe('GET')
    expect(new Headers(init?.headers).get('X-Anatomy-Bridge')).toBe(TOKEN)
  })

  it('leaves out each entry that is not a copy, and lists none for an answer that is not a list', async () => {
    const odd = [
      { ...listed, id: 'x' },
      { ...listed, folder: 5 },
      { ...listed, here: 'yes' },
      { ...listed, savedAt: 'yesterday' },
      { ...listed, items: -1 },
      null,
    ]
    expect(await copiesServer(() => json(200, { copies: [...odd, listed] })).copies.list('refund-approval')).toHaveLength(1)
    expect(await copiesServer(() => json(200, { copies: 'all' })).copies.list('refund-approval')).toEqual([])
    expect(await copiesServer(() => new Response('{', { status: 200 })).copies.list('refund-approval')).toEqual([])
  })

  it('lists none when the server does not hold the board, and throws for any other refusal', async () => {
    expect(await copiesServer(() => json(404, { error: 'no-board' })).copies.list('refund-approval')).toEqual([])
    await expect(copiesServer(() => json(400, { error: 'bad-request' })).copies.list('refund-approval')).rejects.toBeInstanceOf(Error)
  })

  it('reads one copy by its id', async () => {
    const { calls, copies } = copiesServer(() => new Response('{"format":"anatomy-layer"}', { status: 200 }))
    expect(await copies.read('refund-approval', ID)).toBe('{"format":"anatomy-layer"}')
    expect(calls[0]!.url.pathname).toBe('/__anatomy/bridge/copy')
    expect([...calls[0]!.url.searchParams]).toEqual([
      ['root', ROOT],
      ['board', 'refund-approval'],
      ['id', ID],
    ])
  })

  it('reads nothing for a copy that is gone, and nothing over the limit of a layer', async () => {
    expect(await copiesServer(() => json(404, { error: 'no-copy' })).copies.read('refund-approval', ID)).toBeUndefined()
    const huge = 'x'.repeat(readLimit(FILES.layer) + 1)
    expect(await copiesServer(() => new Response(huge, { status: 200 })).copies.read('refund-approval', ID)).toBeUndefined()
  })

  it('reads no body that says it is over the limit of a layer', async () => {
    let pulled = false
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled = true
          controller.enqueue(new TextEncoder().encode('{}'))
          controller.close()
        },
      },
      { highWaterMark: 0 },
    )
    const res = new Response(body, { status: 200, headers: { 'Content-Length': String(readLimit(FILES.layer) + 1) } })
    expect(await copiesServer(() => res).copies.read('refund-approval', ID)).toBeUndefined()
    expect(pulled).toBe(false)
  })

  for (const [lost, lose] of [
    ['its token', (server: ReturnType<typeof restartableServer>) => server.restart()],
    ['the root', (server: ReturnType<typeof restartableServer>) => void (server.state.root = 't'.repeat(32))],
  ] as const) {
    it(`lists and reads again after the server lost ${lost}`, async () => {
      const server = restartableServer()
      const folder = await server.opened()
      lose(server)
      expect(await folder.copies!.list('refund-approval')).toEqual([{ ...KEPT_COPY, savedAt: new Date(KEPT_COPY.savedAt) }])
      expect(server.calls.map(pathOf)).toEqual(['GET bridge/copies', 'GET /app/', 'POST bridge/open', 'GET bridge/copies'])
      server.calls.length = 0
      server.state.token = 'd'.repeat(64)
      server.state.root = 'u'.repeat(32)
      expect(await folder.copies!.read('refund-approval', KEPT_COPY.id)).toBe('{"kept":1}')
      expect(server.calls.map(pathOf)).toEqual(['GET bridge/copy', 'GET /app/', 'POST bridge/open', 'GET bridge/copy'])
      expect(server.events.stopped).not.toHaveBeenCalled()
    })
  }

  it('never sends a board or an id that is not one', async () => {
    const { calls, copies } = copiesServer(() => json(200, { copies: [listed] }))
    expect(await copies.list('../etc')).toEqual([])
    expect(await copies.read('refund-approval', '../x')).toBeUndefined()
    expect(calls).toHaveLength(0)
  })
})
