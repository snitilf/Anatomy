import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { bridgeFolder, bridgeFolderAccess, bridgeToken, RESTARTED_MESSAGE, type AskPath, type OpenPath } from './bridge'
import { FILES, FileTooLargeError, readLimit, type Folder } from './folder'

const TOKEN = 'a'.repeat(64)

interface Call {
  url: URL
  method: string
  token: string | null
  body: string | undefined
}

/** A stand-in for the server: files by name, one root, and a log of every request. */
function fakeServer(files: Record<string, string> = {}, options: { sizes?: Record<string, number>; refuse?: number } = {}) {
  const calls: Call[] = []
  const store = new Map(Object.entries(files))
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://127.0.0.1:1')
    const body = typeof init?.body === 'string' ? init.body : ''
    const headers = new Headers(init?.headers)
    calls.push({ url, method: init?.method ?? 'GET', token: headers.get('X-Anatomy-Bridge'), body: body === '' ? undefined : body })
    if (options.refuse) return json(options.refuse, { error: options.refuse === 403 ? 'forbidden' : 'no-root' })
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
    const text = store.get(name)
    if (text === undefined) return json(404, { error: 'missing' })
    const size = options.sizes?.[name] ?? new TextEncoder().encode(text).length
    if (url.pathname.endsWith('/stat')) return json(200, { lastModified: 5, size })
    return new Response(text, { status: 200, headers: { 'X-Anatomy-Modified': '7' } })
  }) as typeof fetch
  return { fetcher, calls, store }
}

const folderOf = (server: ReturnType<typeof fakeServer>): Folder => bridgeFolder(TOKEN, 'r'.repeat(32), 'shop', server.fetcher)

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
    expect(await folderOf(server).read(FILES.board)).toEqual({ text: 'héllo', stamp: { lastModified: 7, size: 6 } })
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

  it.each([403, 404])('turns a %s answer into the restart message', async (status) => {
    const folder = folderOf(fakeServer({ [FILES.layer]: '{}' }, { refuse: status }))
    await expect(folder.stat(FILES.layer)).rejects.toThrow(RESTARTED_MESSAGE)
    await expect(folder.read(FILES.layer)).rejects.toThrow(RESTARTED_MESSAGE)
    await expect(folder.write(FILES.layer, '{}')).rejects.toThrow(RESTARTED_MESSAGE)
  })
})

describe('the bridge folder access', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
  })

  const never: AskPath = async () => undefined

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

  it('reports a refused token or a server that no longer answers as a restart', async () => {
    for (const fetcher of [fakeServer({}, { refuse: 403 }).fetcher, (async () => Promise.reject(new TypeError('offline'))) as typeof fetch]) {
      await bridgeFolderAccess(
        TOKEN,
        async (ask) => {
          expect(await ask('/home/me/shop')).toBe('restarted')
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
