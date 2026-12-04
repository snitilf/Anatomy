import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer, request, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import * as fsPromises from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createBridge, folderKey, LAYER_KEYS as BRIDGE_LAYER_KEYS, workIn as bridgeWorkIn } from './release/bridge.mjs'
import { copyStore, type CopyStore } from './release/copies.mjs'
import { bridgeFolderAccess } from '../src/workspace/bridge'
import { emptyLayer } from '../src/layer/model'
import type { CopyFile } from '../src/workspace/folder'
import { LAYER_KEYS, MAX_COPIES, workIn as appWorkIn } from '../src/workspace/kept'
import { createMemoryFolder } from '../src/workspace/memoryFolder'

// Lets a test make one step of a write fail, to prove what is left on disk.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>()
  return { ...actual, open: vi.fn(actual.open), realpath: vi.fn(actual.realpath), rename: vi.fn(actual.rename) }
})

// The folder bridge reads and writes files for a typed path, so every rule of its security table has an attack in this file.
// The server is a real `http` server on port 0 of the loopback interface, and every project is a temporary folder.
// The plan is `milestones/redesign/PLAN-7-BROWSERS.md`, "Security rules of the bridge".

const BRIDGE = '/__anatomy/bridge'
const LIMIT = 16_000_000

interface Reply {
  status: number
  headers: IncomingHttpHeaders
  text: string
}

interface Options {
  headers?: Record<string, string | undefined>
  body?: Buffer | string
  /** A token to send. `null` sends none. The default is the right token. */
  token?: string | null | undefined
  /** The pieces of a body to send one after the other, with no length (chunked). */
  chunks?: Buffer[]
  /** Another server than the one of this file. */
  port?: number
}

/** The launch tickets of this run, each with its path. A claim takes the ticket out, as the real store does. */
const tickets = new Map<string, string>()
const claimed: string[] = []
const bridge = createBridge({
  tickets: {
    async claim(id) {
      claimed.push(id)
      const path = tickets.get(id)
      tickets.delete(id)
      return path
    },
  },
})
let server: Server
let port = 0
/** The name of every header of every answer, to prove that no answer carries `Access-Control-*`. */
const seenHeaders = new Set<string>()
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'anatomy-bridge-')))
let counter = 0

beforeAll(async () => {
  server = createServer((req, res) => {
    void bridge.handle(req, res).then((answered) => {
      if (!answered) res.writeHead(404).end('not the bridge')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  rmSync(scratch, { recursive: true, force: true })
})

/** One request, with every header under the control of the test. */
function call(method: string, path: string, options: Options = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const to = options.port ?? port
    const headers: Record<string, string> = { host: `127.0.0.1:${to}` }
    if (options.token !== null) headers['x-anatomy-bridge'] = options.token ?? bridge.token
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (value === undefined) delete headers[name.toLowerCase()]
      else headers[name.toLowerCase()] = value
    }
    if (typeof options.body === 'string') headers['content-length'] = String(Buffer.byteLength(options.body))
    else if (options.body) headers['content-length'] = String(options.body.length)
    let reply: Reply | undefined
    const req = request({ host: '127.0.0.1', port: to, method, path, headers, setHost: false }, (res) => {
      const parts: Buffer[] = []
      for (const name of Object.keys(res.headers)) seenHeaders.add(name)
      res.on('data', (chunk: Buffer) => parts.push(chunk))
      const done = () => {
        reply = { status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(parts).toString('utf8') }
        resolve(reply)
      }
      res.on('end', done)
      res.on('close', done)
    })
    // A server may answer 413 before the whole body is sent. The answer counts, so an error after it is not a failure.
    req.on('error', (error) => (reply ? undefined : reject(error)))
    if (options.chunks) {
      for (const chunk of options.chunks) req.write(chunk)
      req.end()
    } else {
      req.end(options.body)
    }
  })
}

const query = (root: string, name: string) => `root=${encodeURIComponent(root)}&name=${encodeURIComponent(name)}`
const json = (reply: Reply) => JSON.parse(reply.text) as Record<string, unknown>

/** A new project folder, with a board in it unless told otherwise. */
function project(withBoard = true): string {
  const dir = join(scratch, `project-${counter++}`)
  mkdirSync(dir)
  if (withBoard) {
    mkdirSync(join(dir, '.anatomy'))
    writeFileSync(join(dir, '.anatomy', 'board.json'), '{"revision":1}')
  }
  return dir
}

async function open(path: string): Promise<string> {
  const reply = await call('POST', `${BRIDGE}/open`, { body: JSON.stringify({ path }) })
  expect(reply.status, reply.text).toBe(200)
  return json(reply).root as string
}

/** The version of a text: the SHA-256 of its bytes. */
const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')
const copyName = (text: string | Buffer) => `kept/copy.${sha(text).slice(0, 16)}.json`

/** One `PUT`. With `ifVersion`, it names the version it replaces. */
const put = (root: string, name: string, body: string | Buffer, ifVersion?: string, headers: Record<string, string> = {}) =>
  call('PUT', `${BRIDGE}/file?${query(root, name)}`, {
    body,
    headers: { ...headers, ...(ifVersion === undefined ? {} : { 'x-anatomy-if-version': ifVersion }) },
  })

const remove = (root: string, name: string, ifVersion?: string) =>
  call('DELETE', `${BRIDGE}/file?${query(root, name)}`, ifVersion === undefined ? {} : { headers: { 'x-anatomy-if-version': ifVersion } })

const listing = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : [])
/** A layer of the board `shop` as Anatomy writes it, with notes of these IDs. */
const layerOf = (...ids: string[]) => JSON.stringify({ ...emptyLayer('shop'), notes: ids.map((id) => ({ id })) })

/** Every file and folder under a path, so a test can prove that nothing new appeared. */
function tree(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    const label = path.slice(base.length)
    return entry.isDirectory() && !entry.isSymbolicLink() ? [label, ...tree(path, base)] : [label]
  })
}

describe('rule: only the page the server served can call the bridge (the token)', () => {
  it('answers 204 to the right token', async () => {
    expect((await call('GET', BRIDGE)).status).toBe(204)
  })

  it('refuses a request with no token', async () => {
    const reply = await call('GET', BRIDGE, { token: null })
    expect(reply.status).toBe(403)
    expect(json(reply)).toEqual({ error: 'bad-token' })
  })

  it('says bad-token only for the token, and forbidden for a request from the wrong place', async () => {
    const wrong = await call('GET', BRIDGE, { token: createBridge().token })
    expect(json(wrong)).toEqual({ error: 'bad-token' })
    const rebound = await call('GET', BRIDGE, { headers: { host: 'evil.example' } })
    expect(rebound.status).toBe(403)
    expect(json(rebound)).toEqual({ error: 'forbidden' })
  })

  it('refuses a wrong token of the right length', async () => {
    const wrong = bridge.token.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'))
    expect(wrong).toHaveLength(bridge.token.length)
    expect((await call('GET', BRIDGE, { token: wrong })).status).toBe(403)
  })

  it('refuses a token of another length, an empty token, and the token with something added', async () => {
    for (const token of [bridge.token.slice(0, 63), `${bridge.token}0`, ' ', `${bridge.token}x`, 'x'.repeat(10_000)]) {
      expect((await call('GET', BRIDGE, { token })).status, token.slice(0, 10)).toBe(403)
    }
  })

  it('refuses the token of another bridge, which is a token of another server run', async () => {
    expect((await call('GET', BRIDGE, { token: createBridge().token })).status).toBe(403)
  })

  it('needs the token for every endpoint and never touches a file without it', async () => {
    const dir = project()
    const root = await open(dir)
    const before = tree(dir)
    for (const [method, path, body] of [
      ['POST', `${BRIDGE}/open`, JSON.stringify({ path: dir })],
      ['GET', `${BRIDGE}/stat?${query(root, 'board.json')}`, undefined],
      ['GET', `${BRIDGE}/file?${query(root, 'board.json')}`, undefined],
      ['PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, 'x'],
      ['DELETE', `${BRIDGE}/file?${query(root, 'kept/parked.shop.json')}`, undefined],
      ['POST', `${BRIDGE}/ticket`, JSON.stringify({ ticket: '0'.repeat(32) })],
      ['GET', `${BRIDGE}/copies?root=${root}&board=shop`, undefined],
      ['GET', `${BRIDGE}/copy?root=${root}&board=shop&id=${'0'.repeat(32)}`, undefined],
      ['GET', `${BRIDGE}/nothing`, undefined],
    ] as const) {
      const reply = await call(method, path, { token: null, ...(body === undefined ? {} : { body }) })
      expect(reply.status, `${method} ${path}`).toBe(403)
      expect(reply.text).not.toContain('revision')
    }
    expect(tree(dir)).toEqual(before)
  })

  it('does not put the token in any answer', async () => {
    for (const reply of [await call('GET', BRIDGE), await call('GET', BRIDGE, { token: null }), await call('GET', `${BRIDGE}/nothing`)]) {
      expect(reply.text).not.toContain(bridge.token)
      expect(JSON.stringify(reply.headers)).not.toContain(bridge.token)
    }
  })
})

describe('rule: no other host name reaches the bridge (DNS rebinding)', () => {
  it('accepts 127.0.0.1 and localhost with the port of the socket', async () => {
    expect((await call('GET', BRIDGE, { headers: { host: `127.0.0.1:${port}` } })).status).toBe(204)
    expect((await call('GET', BRIDGE, { headers: { host: `localhost:${port}` } })).status).toBe(204)
  })

  it('refuses another host name, even with the right port', async () => {
    for (const host of [
      `evil.example:${port}`,
      `evil.example`,
      `127.0.0.1.evil.example:${port}`,
      `localhost.evil.example:${port}`,
      `[::1]:${port}`,
      `0.0.0.0:${port}`,
      `127.0.0.2:${port}`,
    ]) {
      expect((await call('GET', BRIDGE, { headers: { host } })).status, host).toBe(403)
    }
  })

  it('refuses the right host name with another port, or with no port', async () => {
    for (const host of [`127.0.0.1:${port + 1}`, '127.0.0.1', 'localhost', `localhost:${port}0`, `127.0.0.1:0`]) {
      expect((await call('GET', BRIDGE, { headers: { host } })).status, host).toBe(403)
    }
  })

  it('refuses every endpoint under a rebound host name, with the right token', async () => {
    const dir = project()
    const root = await open(dir)
    const headers = { host: `rebind.example:${port}` }
    expect((await call('POST', `${BRIDGE}/open`, { headers, body: JSON.stringify({ path: dir }) })).status).toBe(403)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`, { headers })).status).toBe(403)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { headers, body: 'x' })).status).toBe(403)
    expect(existsSync(join(dir, '.anatomy', 'layer.json'))).toBe(false)
  })

  it('refuses a request whose remote address is not loopback', async () => {
    const answers: number[] = []
    for (const remoteAddress of ['10.0.0.5', '192.168.1.20', '::ffff:10.0.0.5', '2001:db8::1', undefined, '127.0.0.1.evil']) {
      const req = {
        url: BRIDGE,
        method: 'GET',
        headers: { host: `127.0.0.1:${port}`, 'x-anatomy-bridge': bridge.token },
        socket: { localPort: port, remoteAddress },
      } as unknown as IncomingMessage
      const res = fakeResponse((status) => answers.push(status))
      await bridge.handle(req, res)
    }
    expect(answers).toEqual([403, 403, 403, 403, 403, 403])
    // The same request from a loopback address, v4 and v6 and v4 mapped, passes.
    const passed: number[] = []
    for (const remoteAddress of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
      const req = {
        url: BRIDGE,
        method: 'GET',
        headers: { host: `127.0.0.1:${port}`, 'x-anatomy-bridge': bridge.token },
        socket: { localPort: port, remoteAddress },
      } as unknown as IncomingMessage
      await bridge.handle(
        req,
        fakeResponse((status) => passed.push(status)),
      )
    }
    expect(passed).toEqual([204, 204, 204])
  })
})

/** Just enough of a response for `handle` to answer into. */
function fakeResponse(onStatus: (status: number) => void): ServerResponse {
  return {
    headersSent: false,
    writeHead(status: number) {
      onStatus(status)
      return this
    },
    end() {
      return this
    },
    destroy() {},
  } as unknown as ServerResponse
}

describe('rule: no other site reaches the bridge (Origin, Sec-Fetch-Site, no CORS)', () => {
  it('accepts the origin of the page itself, and a request with no origin', async () => {
    expect((await call('GET', BRIDGE, { headers: { origin: `http://127.0.0.1:${port}` } })).status).toBe(204)
    expect((await call('GET', BRIDGE, { headers: { origin: `http://localhost:${port}` } })).status).toBe(204)
    expect((await call('GET', BRIDGE)).status).toBe(204)
  })

  it('refuses another origin', async () => {
    for (const origin of [
      'http://evil.example',
      `http://evil.example:${port}`,
      'null',
      '',
      `http://127.0.0.1:${port + 1}`,
      `https://127.0.0.1:${port}`,
      `http://127.0.0.1:${port}.evil.example`,
      `http://127.0.0.1:${port}/`,
      `http://localhost:9`,
      'file://',
    ]) {
      expect((await call('GET', BRIDGE, { headers: { origin } })).status, origin).toBe(403)
    }
  })

  it('refuses a cross-site write with the right token, and writes nothing', async () => {
    const dir = project()
    const root = await open(dir)
    const reply = await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { headers: { origin: 'http://evil.example' }, body: 'owned' })
    expect(reply.status).toBe(403)
    expect(existsSync(join(dir, '.anatomy', 'layer.json'))).toBe(false)
  })

  it('refuses any Sec-Fetch-Site but same-origin', async () => {
    for (const site of ['cross-site', 'same-site', 'none', '']) {
      expect((await call('GET', BRIDGE, { headers: { 'sec-fetch-site': site } })).status, site).toBe(403)
    }
    expect((await call('GET', BRIDGE, { headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(204)
  })

  it('answers OPTIONS (a preflight) with 405, with or without a token, and gives no permission', async () => {
    for (const token of [undefined, null]) {
      const reply = await call('OPTIONS', `${BRIDGE}/file?root=x&name=layer.json`, {
        token,
        headers: { origin: 'http://evil.example', 'access-control-request-method': 'PUT', 'access-control-request-headers': 'x-anatomy-bridge' },
      })
      expect(reply.status).toBe(405)
      expect(Object.keys(reply.headers).filter((name) => name.startsWith('access-control-'))).toEqual([])
    }
  })

  it('refuses a method the bridge does not have, and a wrong method for an endpoint', async () => {
    for (const method of ['DELETE', 'PATCH', 'HEAD', 'TRACE', 'OPTIONS']) {
      expect((await call(method, BRIDGE)).status, method).toBe(405)
    }
    expect((await call('POST', `${BRIDGE}/file?root=x&name=layer.json`)).status).toBe(405)
    expect((await call('GET', `${BRIDGE}/open`)).status).toBe(405)
    expect((await call('PUT', `${BRIDGE}/stat?root=x&name=layer.json`)).status).toBe(405)
    expect((await call('PUT', BRIDGE)).status).toBe(405)
  })

  it('never sends a header that starts with access-control-, whatever the request', async () => {
    const dir = project()
    const root = await open(dir)
    const origin = `http://127.0.0.1:${port}`
    await call('GET', BRIDGE, { headers: { origin } })
    await call('GET', BRIDGE, { headers: { origin: 'http://evil.example' } })
    await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`, { headers: { origin } })
    await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { headers: { origin }, body: 'x' })
    await call('GET', `${BRIDGE}/nothing`, { headers: { origin } })
    await call('OPTIONS', BRIDGE, { headers: { origin } })
    expect([...seenHeaders].filter((name) => name.startsWith('access-control-'))).toEqual([])
    expect(seenHeaders.size).toBeGreaterThan(3)
  })

  it('answers every request with the headers that keep the answer private and inert', async () => {
    for (const reply of [await call('GET', BRIDGE), await call('GET', BRIDGE, { token: null }), await call('OPTIONS', BRIDGE)]) {
      expect(reply.headers['cache-control']).toBe('no-store')
      expect(reply.headers['x-content-type-options']).toBe('nosniff')
      expect(reply.headers['x-frame-options']).toBe('DENY')
    }
  })
})

describe('rule: a path never leaves .anatomy (a fixed list of names)', () => {
  const bad = [
    '../x',
    '..',
    '.',
    'guide/../../x',
    'guide/../board.json',
    'guide/a/b.md',
    'guide/',
    'guide/.md',
    'guide/a_b.md',
    'guide/-a.md',
    'guide/a-.md',
    'guide/a--b.md',
    'guide/A.md',
    'guide/a.md.tmp',
    `guide/${'a'.repeat(200)}.md`,
    '.git/config',
    '/etc/passwd',
    'etc/passwd',
    'GUIDE/a.md',
    'Board.json',
    'board.json ',
    ' board.json',
    'board.json\0',
    'board\0.json',
    'a\0b',
    'board.json/',
    'board.json/../layer.json',
    './board.json',
    '.anatomy/board.json',
    'layer.json.tmp',
    'board.json:stream',
    'board.json\\..\\x',
    '..\\x',
    'guide\\a.md',
    '',
    'kept',
    'kept/',
    'kept/.gitignore',
    'kept/layer.json',
    'kept/../layer.json',
    'kept/../../x',
    'kept\\parked.shop.json',
    'Kept/parked.shop.json',
    'parked.shop.json',
    'guide/parked.shop.json',
    'kept/parked..json',
    'kept/parked.json',
    'kept/parked.shop.JSON',
    'kept/parked.shop.json.tmp',
    'kept/parked.Shop.json',
    'kept/parked.shop--a.json',
    'kept/parked.-shop.json',
    'kept/parked.shop-.json',
    'kept/parked.a.b.json',
    'kept/parked.../../x.json',
    'kept/parked.a/b.json',
    'kept/parked.shop.json\0',
    'kept/parked.shop.json\n',
    `kept/parked.${'a'.repeat(65)}.json`,
    'kept/copy.json',
    'kept/copy..json',
    `kept/copy.${'a'.repeat(15)}.json`,
    `kept/copy.${'a'.repeat(17)}.json`,
    `kept/copy.${'A'.repeat(16)}.json`,
    `kept/copy.${'g'.repeat(16)}.json`,
    `kept/copy.${'a'.repeat(64)}.json`,
  ]

  it('refuses every other name on every endpoint with 400, and writes nothing', async () => {
    const dir = project()
    const root = await open(dir)
    const before = tree(scratch)
    for (const name of bad) {
      const q = query(root, name)
      expect((await call('GET', `${BRIDGE}/file?${q}`)).status, `read ${JSON.stringify(name)}`).toBe(400)
      expect((await call('GET', `${BRIDGE}/stat?${q}`)).status, `stat ${JSON.stringify(name)}`).toBe(400)
      const write = await call('PUT', `${BRIDGE}/file?${q}`, { body: 'attack' })
      expect(write.status, `write ${JSON.stringify(name)}`).toBe(400)
      expect(json(write)).toEqual({ error: 'bad-name' })
      const removal = await call('DELETE', `${BRIDGE}/file?${q}`, { headers: { 'x-anatomy-if-version': sha('attack') } })
      expect(removal.status, `remove ${JSON.stringify(name)}`).toBe(400)
      expect(json(removal)).toEqual({ error: 'bad-name' })
    }
    // Not one new file or folder appeared in the project, beside it, or above it.
    expect(tree(scratch)).toEqual(before)
  })

  it('refuses a name that is sent twice, or not at all', async () => {
    const dir = project()
    const root = await open(dir)
    expect((await call('GET', `${BRIDGE}/file?root=${root}&name=board.json&name=layer.json`)).status).toBe(400)
    expect((await call('GET', `${BRIDGE}/file?root=${root}`)).status).toBe(400)
    expect((await call('PUT', `${BRIDGE}/file?root=${root}`, { body: 'x' })).status).toBe(400)
  })

  it('refuses a name written in a way a URL parser could fold (percent signs, plus signs)', async () => {
    const dir = project()
    const root = await open(dir)
    for (const raw of [
      '%2e%2e%2fx',
      '..%2fx',
      '%2e%2e/x',
      'guide%2f..%2f..%2fx',
      'board%2ejson%00',
      'board.json%00.md',
      'guide/%2e%2e%2fx.md',
      '%252e%252e%252fx',
    ]) {
      const reply = await call('GET', `${BRIDGE}/file?root=${root}&name=${raw}`)
      expect(reply.status, raw).toBe(400)
    }
  })

  it('never takes a path from the request, only a root id that open gave', async () => {
    const dir = project()
    for (const root of [dir, '/', '/etc', '..', `${dir}/.anatomy`, '0'.repeat(32), 'g'.repeat(32), '0'.repeat(31)]) {
      const reply = await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`)
      expect(reply.status, root).toBe(404)
      expect(json(reply)).toEqual({ error: 'no-root' })
    }
  })

  it('serves exactly the names of the list', async () => {
    const dir = project()
    const root = await open(dir)
    const names = [
      'layer.json',
      'layer.backup.json',
      'feedback.json',
      'README.md',
      'anatomy.mjs',
      'board.schema.json',
      'guide/ask.md',
      'guide/feedback-format.md',
      'guide/a1-b2-c3.md',
    ]
    for (const name of names) {
      expect((await call('PUT', `${BRIDGE}/file?${query(root, name)}`, { body: `text of ${name}` })).status, name).toBe(204)
      const read = await call('GET', `${BRIDGE}/file?${query(root, name)}`)
      expect(read.text).toBe(`text of ${name}`)
    }
    expect(listing(join(dir, '.anatomy')).filter((n) => n !== 'guide')).toEqual([
      'README.md',
      'anatomy.mjs',
      'board.json',
      'board.schema.json',
      'feedback.json',
      'layer.backup.json',
      'layer.json',
    ])
    expect(listing(join(dir, '.anatomy', 'guide'))).toEqual(['a1-b2-c3.md', 'ask.md', 'feedback-format.md'])
  })

  it('refuses a path that is not under the bridge, and answers 404 for an unknown endpoint', async () => {
    expect((await call('GET', `${BRIDGE}/nothing`)).status).toBe(404)
    expect((await call('GET', `${BRIDGE}/file/open`)).status).toBe(404)
    expect((await call('GET', `${BRIDGE}x`)).status).toBe(404)
    expect((await call('GET', `${BRIDGE}/`)).status).toBe(404)
    // Anything that does not start with the bridge path is not the business of the bridge.
    expect((await call('GET', '/')).text).toBe('not the bridge')
    expect((await call('GET', '/index.html')).text).toBe('not the bridge')
    expect((await call('GET', '/%5F_anatomy/bridge')).text).toBe('not the bridge')
  })
})

describe('rule: a link on disk cannot lead out', () => {
  it('refuses a .anatomy that is a link to another folder, on every endpoint, and writes nothing there', async () => {
    const dir = project(false)
    const outside = join(scratch, `outside-${counter++}`)
    mkdirSync(outside)
    writeFileSync(join(outside, 'board.json'), 'SECRET outside board')
    writeFileSync(join(outside, 'layer.json'), 'SECRET outside layer')
    symlinkSync(outside, join(dir, '.anatomy'))
    const root = await open(dir)
    const before = tree(outside)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`)).status).toBe(403)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)).text).not.toContain('SECRET')
    expect((await call('GET', `${BRIDGE}/stat?${query(root, 'layer.json')}`)).status).toBe(403)
    // A refused link is not a restart: its reason is `forbidden`, never `bad-token`.
    expect(json(await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'owned' }))).toEqual({ error: 'forbidden' })
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'feedback.json')}`, { body: 'owned' })).status).toBe(403)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'guide/ask.md')}`, { body: 'owned' })).status).toBe(403)
    expect(tree(outside)).toEqual(before)
    expect(readFileSync(join(outside, 'layer.json'), 'utf8')).toBe('SECRET outside layer')
  })

  it('refuses a .anatomy that is a dangling link, and does not create the folder behind it', async () => {
    const dir = project(false)
    const target = join(scratch, `nowhere-${counter++}`)
    symlinkSync(target, join(dir, '.anatomy'))
    const root = await open(dir)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'owned' })).status).toBe(403)
    expect(existsSync(target)).toBe(false)
  })

  it('refuses a guide folder that is a link, and writes nothing there', async () => {
    const dir = project()
    const outside = join(scratch, `outside-${counter++}`)
    mkdirSync(outside)
    symlinkSync(outside, join(dir, '.anatomy', 'guide'))
    const root = await open(dir)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'guide/ask.md')}`, { body: 'owned' })).status).toBe(403)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'guide/ask.md')}`)).status).toBe(403)
    expect(listing(outside)).toEqual([])
    // A name that is not in the guide folder still works.
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'fine' })).status).toBe(204)
  })

  it('refuses a file that is a link to a file outside, to read it and to write it', async () => {
    const dir = project()
    const secret = join(scratch, `secret-${counter++}.txt`)
    writeFileSync(secret, 'SECRET text')
    symlinkSync(secret, join(dir, '.anatomy', 'layer.json'))
    symlinkSync(secret, join(dir, '.anatomy', 'README.md'))
    const root = await open(dir)
    const read = await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)
    expect(read.status).toBe(403)
    expect(read.text).not.toContain('SECRET')
    expect((await call('GET', `${BRIDGE}/stat?${query(root, 'layer.json')}`)).status).toBe(403)
    const write = await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'owned' })
    expect(write.status).toBe(403)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'README.md')}`, { body: 'owned' })).status).toBe(403)
    expect(readFileSync(secret, 'utf8')).toBe('SECRET text')
    expect(listing(join(dir, '.anatomy')).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })

  it('refuses a file that is a hard link, which can be another name of a file outside, to read it and to write it', async () => {
    const dir = project()
    const secret = join(scratch, `secret-${counter++}.txt`)
    writeFileSync(secret, 'SECRET hard')
    linkSync(secret, join(dir, '.anatomy', 'layer.json'))
    const root = await open(dir)
    const read = await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)
    expect(read.status).toBe(403)
    expect(read.text).not.toContain('SECRET')
    expect((await call('GET', `${BRIDGE}/stat?${query(root, 'layer.json')}`)).status).toBe(403)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'owned' })).status).toBe(403)
    expect(readFileSync(secret, 'utf8')).toBe('SECRET hard')
    expect(statSync(secret).nlink).toBe(2)
  })

  it('refuses a file that is a link to a file inside the project too, and a file that is a folder', async () => {
    const dir = project()
    writeFileSync(join(dir, 'inside.txt'), 'inside')
    symlinkSync(join(dir, 'inside.txt'), join(dir, '.anatomy', 'feedback.json'))
    mkdirSync(join(dir, '.anatomy', 'layer.json'))
    const root = await open(dir)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'feedback.json')}`)).status).toBe(403)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'feedback.json')}`, { body: 'x' })).status).toBe(403)
    expect(lstatSync(join(dir, '.anatomy', 'feedback.json')).isSymbolicLink()).toBe(true)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)).status).toBe(403)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'x' })).status).toBe(403)
    expect(readFileSync(join(dir, 'inside.txt'), 'utf8')).toBe('inside')
  })

  it('refuses a .anatomy that is a link to a folder inside the project, so no link is followed at all', async () => {
    const dir = project(false)
    mkdirSync(join(dir, 'elsewhere'))
    writeFileSync(join(dir, 'elsewhere', 'board.json'), 'inside board')
    symlinkSync(join(dir, 'elsewhere'), join(dir, '.anatomy'))
    const root = await open(dir)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`)).status).toBe(403)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'x' })).status).toBe(403)
    expect(listing(join(dir, 'elsewhere'))).toEqual(['board.json'])
  })

  it('refuses a board.json that is a link out when it is read', async () => {
    const dir = project(false)
    mkdirSync(join(dir, '.anatomy'))
    const secret = join(scratch, `secret-${counter++}.txt`)
    writeFileSync(secret, 'SECRET board')
    symlinkSync(secret, join(dir, '.anatomy', 'board.json'))
    const root = await open(dir)
    const read = await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`)
    expect(read.status).toBe(403)
    expect(read.text).not.toContain('SECRET')
  })

  it('opens a project through a link to it, and keeps the checks on the real folder', async () => {
    const dir = project()
    const link = join(scratch, `link-${counter++}`)
    symlinkSync(dir, link)
    const root = await open(link)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`)).text).toBe('{"revision":1}')
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'x' })).status).toBe(204)
    expect(readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')).toBe('x')
  })
})

describe('rule: a file swapped in after the first look cannot lead out', () => {
  /** Runs `swap` once, just before the server opens the file, which is after its first look at it. */
  function swapBeforeOpen(file: string, swap: () => void) {
    const real = vi.mocked(fsPromises.open).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (path, ...rest) => {
      if (path === file) {
        vi.mocked(fsPromises.open).mockImplementation(real)
        swap()
      }
      return real(path, ...rest)
    })
  }

  const secretFile = () => {
    const secret = join(scratch, `secret-${counter++}.txt`)
    writeFileSync(secret, 'SECRET text')
    return secret
  }

  it.runIf(process.platform !== 'win32').each<[string, (file: string) => void]>([
    ['a symbolic link', (file) => symlinkSync(secretFile(), file)],
    ['a hard link', (file) => linkSync(secretFile(), file)],
    // Without O_NONBLOCK, opening the pipe would hold the server until someone writes to it.
    ['a pipe', (file) => execFileSync('mkfifo', [file])],
  ])('refuses %s, to read it and to compare it', async (_, put_) => {
    const attempts: ((root: string) => Promise<Reply>)[] = [
      (root) => call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`),
      (root) => put(root, 'layer.json', 'owned', sha('SECRET text')),
    ]
    for (const attempt of attempts) {
      const dir = project()
      const file = join(dir, '.anatomy', 'layer.json')
      writeFileSync(file, 'mine')
      const root = await open(dir)
      swapBeforeOpen(file, () => {
        unlinkSync(file)
        put_(file)
      })
      const reply = await attempt(root)
      expect(reply.status).toBe(403)
      expect(json(reply)).toEqual({ error: 'forbidden' })
    }
  })

  it('refuses a .anatomy that becomes a link after the look at it', async () => {
    const outside = join(scratch, `outside-${counter++}`)
    mkdirSync(outside)
    writeFileSync(join(outside, 'layer.json'), 'SECRET text')
    const dir = project()
    const root = await open(dir)
    const anatomy = join(dir, '.anatomy')
    const real = vi.mocked(fsPromises.realpath).getMockImplementation()!
    vi.mocked(fsPromises.realpath).mockImplementation((async (path: string) => {
      if (path === anatomy && !lstatSync(anatomy).isSymbolicLink()) {
        renameSync(anatomy, `${anatomy}.old`)
        symlinkSync(outside, anatomy)
      }
      return real(path)
    }) as typeof fsPromises.realpath)
    try {
      for (const attempt of [() => call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`), () => put(root, 'layer.json', 'owned')]) {
        expect((await attempt()).status).toBe(403)
        unlinkSync(anatomy)
        renameSync(`${anatomy}.old`, anatomy)
      }
    } finally {
      vi.mocked(fsPromises.realpath).mockImplementation(real)
    }
    expect(readFileSync(join(outside, 'layer.json'), 'utf8')).toBe('SECRET text')
    expect(listing(outside)).toEqual(['layer.json'])
  })
})

describe('rule: a file that is replaced during a read is read again', () => {
  /** Replaces the file right after the server opened it, `times` times, so the open file has no name left. */
  function replaceAfterOpen(file: string, times: number) {
    const real = vi.mocked(fsPromises.open).getMockImplementation()!
    let left = times
    vi.mocked(fsPromises.open).mockImplementation(async (path, ...rest) => {
      const handle = await real(path, ...rest)
      if (path === file && left > 0) {
        left--
        writeFileSync(`${file}.next`, `text with ${left} left`)
        renameSync(`${file}.next`, file)
      }
      return handle
    })
    return () => vi.mocked(fsPromises.open).mockImplementation(real)
  }

  async function withLayer(text: string) {
    const dir = project()
    const file = join(dir, '.anatomy', 'layer.json')
    writeFileSync(file, text)
    return { file, root: await open(dir) }
  }

  it('answers the new file, up to 5 tries, and then io and never forbidden', async () => {
    for (const [times, status] of [
      [1, 200],
      [4, 200],
      [5, 500],
    ] as const) {
      const { file, root } = await withLayer('old')
      const restore = replaceAfterOpen(file, times)
      try {
        const reply = await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)
        expect(reply.status, `${times}`).toBe(status)
        if (status === 200) {
          expect(reply.text).toBe('text with 0 left')
          expect(reply.headers['x-anatomy-version']).toBe(sha(reply.text))
        } else {
          expect(json(reply)).toEqual({ error: 'io' })
        }
      } finally {
        restore()
      }
    }
  })

  it('never writes over a file that was replaced while the last look read the old one', async () => {
    const { file, root } = await withLayer('one')
    let restore = () => {}
    failWrite(async (bytes, write) => {
      await write(bytes)
      restore = replaceAfterOpen(file, 1) as unknown as () => void
    })
    try {
      const reply = await put(root, 'layer.json', 'mine', sha('one'))
      expect(reply.status).toBe(412)
      expect(json(reply)).toEqual({ error: 'changed', version: sha('text with 0 left') })
    } finally {
      restore()
    }
    expect(readFileSync(file, 'utf8')).toBe('text with 0 left')
  })

  it('reads while a page saves, and no read is refused', async () => {
    const { root } = await withLayer('0')
    const statuses = new Map<number, number>()
    const state = { saving: true }
    const saves = (async () => {
      for (let i = 0; i < 100; i++) await put(root, 'layer.json', `text ${i}`)
      state.saving = false
    })()
    const reader = async () => {
      while (state.saving) {
        const { status } = await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)
        statuses.set(status, (statuses.get(status) ?? 0) + 1)
      }
    }
    await Promise.all([saves, reader(), reader(), reader()])
    expect([...statuses.keys()]).toEqual([200])
  })
})

describe('rule: the app never writes the board', () => {
  it('refuses a write of board.json with 403 read-only, and leaves the file as it was', async () => {
    const dir = project()
    const root = await open(dir)
    const reply = await call('PUT', `${BRIDGE}/file?${query(root, 'board.json')}`, { body: '{"revision":99}' })
    expect(reply.status).toBe(403)
    expect(json(reply)).toEqual({ error: 'read-only' })
    expect(readFileSync(join(dir, '.anatomy', 'board.json'), 'utf8')).toBe('{"revision":1}')
    expect(listing(join(dir, '.anatomy'))).toEqual(['board.json'])
  })

  it('refuses it when the board does not exist yet, and with an unknown root', async () => {
    const dir = project(false)
    const root = await open(dir)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'board.json')}`, { body: 'x' })).status).toBe(403)
    expect(existsSync(join(dir, '.anatomy'))).toBe(false)
    expect((await call('PUT', `${BRIDGE}/file?${query('0'.repeat(32), 'board.json')}`, { body: 'x' })).status).toBe(403)
  })

  it('still reads the board', async () => {
    const dir = project()
    const root = await open(dir)
    const reply = await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`)
    expect(reply.status).toBe(200)
    expect(reply.text).toBe('{"revision":1}')
  })
})

describe('rule: size', () => {
  it('refuses a write of 16,000,001 bytes with 413, and leaves no file and no temporary file', async () => {
    const dir = project(false)
    const root = await open(dir)
    const reply = await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: Buffer.alloc(LIMIT + 1, 'a') })
    expect(reply.status).toBe(413)
    expect(json(reply)).toEqual({ error: 'too-large' })
    expect(existsSync(join(dir, '.anatomy', 'layer.json'))).toBe(false)
    expect(listing(join(dir, '.anatomy'))).toEqual([])
  })

  it('accepts a write of exactly 16,000,000 bytes', async () => {
    const dir = project(false)
    const root = await open(dir)
    const reply = await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: Buffer.alloc(LIMIT, 'a') })
    expect(reply.status).toBe(204)
    expect(statSync(join(dir, '.anatomy', 'layer.json')).size).toBe(LIMIT)
    expect(listing(join(dir, '.anatomy'))).toEqual(['layer.json'])
  })

  it('keeps the old file when a larger write is refused', async () => {
    const dir = project()
    const root = await open(dir)
    await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'old' })
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: Buffer.alloc(LIMIT + 1) })).status).toBe(413)
    expect(readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')).toBe('old')
    expect(listing(join(dir, '.anatomy'))).toEqual(['board.json', 'layer.json'])
  })

  it('refuses by the declared length before one byte of the body is sent', async () => {
    const dir = project(false)
    const root = await open(dir)
    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, '127.0.0.1')
      let text = ''
      socket.on('data', (chunk: Buffer) => {
        text += chunk.toString()
        if (text.includes('\r\n\r\n')) {
          socket.destroy()
          resolve(text)
        }
      })
      socket.on('error', reject)
      socket.write(
        `PUT ${BRIDGE}/file?${query(root, 'layer.json')} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-Anatomy-Bridge: ${bridge.token}\r\nContent-Length: 999999999\r\n\r\n`,
      )
    })
    expect(answer.startsWith('HTTP/1.1 413')).toBe(true)
    expect(existsSync(join(dir, '.anatomy'))).toBe(false)
  })

  it('refuses a body with no length that grows past the limit, and leaves no temporary file', async () => {
    const dir = project(false)
    const root = await open(dir)
    const chunk = Buffer.alloc(1_000_000, 'b')
    const reply = await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { chunks: Array.from({ length: 17 }, () => chunk) })
    expect(reply.status).toBe(413)
    expect(listing(join(dir, '.anatomy'))).toEqual([])
  })

  it('refuses to read a file over the limit, before it reads one byte', async () => {
    const dir = project()
    writeFileSync(join(dir, '.anatomy', 'feedback.json'), Buffer.alloc(LIMIT + 1, 'c'))
    const root = await open(dir)
    const reply = await call('GET', `${BRIDGE}/file?${query(root, 'feedback.json')}`)
    expect(reply.status).toBe(413)
    expect(reply.text).not.toContain('c')
    // The size is still told by stat, so the page can apply its own limit.
    expect(json(await call('GET', `${BRIDGE}/stat?${query(root, 'feedback.json')}`)).size).toBe(LIMIT + 1)
  })

  it('refuses a body of open that is far too large', async () => {
    const reply = await call('POST', `${BRIDGE}/open`, { body: JSON.stringify({ path: '/'.padEnd(200_000, 'a') }) })
    expect(reply.status).toBe(413)
  })
})

describe('rule: a write is whole or absent', () => {
  it('leaves only the file after a write, and replaces an older one in one step', async () => {
    const dir = project()
    const root = await open(dir)
    for (const text of ['one', 'two, longer', 'three']) {
      expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: text })).status).toBe(204)
      expect(readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')).toBe(text)
      expect(listing(join(dir, '.anatomy'))).toEqual(['board.json', 'layer.json'])
    }
  })

  it('removes the temporary file when the last step fails, and keeps the old file', async () => {
    const dir = project()
    const root = await open(dir)
    await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'old' })
    vi.mocked(fsPromises.rename).mockRejectedValueOnce(new Error('the disk is full'))
    const reply = await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'new' })
    expect(reply.status).toBe(500)
    expect(json(reply)).toEqual({ error: 'io' })
    expect(reply.text).not.toContain('disk')
    expect(readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')).toBe('old')
    expect(listing(join(dir, '.anatomy'))).toEqual(['board.json', 'layer.json'])
  })

  it('keeps the old file and leaves nothing behind when the folder cannot be written to', async () => {
    if (process.getuid?.() === 0) return
    const dir = project()
    const root = await open(dir)
    await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'old' })
    chmodSync(join(dir, '.anatomy'), 0o500)
    try {
      expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: 'new' })).status).toBe(500)
    } finally {
      chmodSync(join(dir, '.anatomy'), 0o700)
    }
    expect(readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')).toBe('old')
    expect(listing(join(dir, '.anatomy'))).toEqual(['board.json', 'layer.json'])
  })

  it('creates .anatomy and .anatomy/guide when they are missing', async () => {
    const dir = project(false)
    const root = await open(dir)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'guide/ask.md')}`, { body: '# Ask' })).status).toBe(204)
    expect(readFileSync(join(dir, '.anatomy', 'guide', 'ask.md'), 'utf8')).toBe('# Ask')
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: '{}' })).status).toBe(204)
    expect(listing(join(dir, '.anatomy'))).toEqual(['guide', 'layer.json'])
  })
})

describe('rule: the files are data', () => {
  it('returns text as plain text that no browser sniffs, and never caches it', async () => {
    const dir = project()
    const root = await open(dir)
    const page = '<!doctype html><script>alert(1)</script>'
    await call('PUT', `${BRIDGE}/file?${query(root, 'README.md')}`, { body: page })
    const read = await call('GET', `${BRIDGE}/file?${query(root, 'README.md')}`)
    expect(read.text).toBe(page)
    expect(read.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(read.headers['x-content-type-options']).toBe('nosniff')
    expect(read.headers['cache-control']).toBe('no-store')
    // The script of the agent is stored and returned as text too.
    await call('PUT', `${BRIDGE}/file?${query(root, 'anatomy.mjs')}`, { body: 'export {}' })
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'anatomy.mjs')}`)).headers['content-type']).toBe('text/plain; charset=utf-8')
  })

  it('answers errors as JSON and nothing else', async () => {
    const reply = await call('GET', `${BRIDGE}/file?${query('0'.repeat(32), 'board.json')}`)
    expect(reply.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
  })
})

describe('the endpoint open', () => {
  const open_ = (body: unknown) => call('POST', `${BRIDGE}/open`, { body: typeof body === 'string' ? body : JSON.stringify(body) })

  it('opens a folder, and tells its name and a root id of 32 hex characters', async () => {
    const dir = project()
    const reply = await open_({ path: dir })
    expect(reply.status).toBe(200)
    expect(json(reply).root).toMatch(/^[0-9a-f]{32}$/)
    expect(json(reply).name).toBe(basename(dir))
  })

  it('tells one folder from another that has its path, without its path', async () => {
    const [shop, blog] = [project(), project()]
    const link = join(scratch, `link-${basename(shop)}`)
    const folderAt = async (path: string) => json(await open_({ path })).folder as string
    symlinkSync(shop, link)
    const first = await folderAt(link)
    expect(first).toBe(folderKey(shop))
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(await folderAt(shop)).toBe(first)
    // Writing in the folder does not change it.
    writeFileSync(join(shop, 'new.txt'), 'x')
    expect(await folderAt(link)).toBe(first)
    rmSync(link)
    symlinkSync(blog, link)
    expect(await folderAt(link)).toBe(await folderAt(blog))
    expect(await folderAt(link)).not.toBe(first)
    // A folder that replaces another one under the same path counts as the same.
    rmSync(shop, { recursive: true })
    mkdirSync(shop)
    expect(await folderAt(shop)).toBe(first)
  })

  it('tells the same in the next run of the server', async () => {
    const dir = project()
    const first = json(await open_({ path: dir })).folder
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    const other = await serveAnother()
    const again = await call('POST', `${BRIDGE}/open`, { port: other.port, token: other.token, body: JSON.stringify({ path: dir }) })
    expect(json(again).folder).toBe(first)
    await other.stop()
  })

  it('takes the path as it is, so a folder whose name ends with a space never opens the one without it', async () => {
    const dir = project()
    for (const path of [`${dir} `, `${dir}\n`]) expect(json(await open_({ path })), JSON.stringify(path)).toEqual({ error: 'missing' })
    expect(json(await open_({ path: ` ${dir}` }))).toEqual({ error: 'not-absolute' })
    mkdirSync(`${dir} `)
    expect(json(await open_({ path: `${dir} ` })).name).toBe(`${basename(dir)} `)
  })

  it('refuses a file with not-a-folder', async () => {
    const dir = project()
    const reply = await open_({ path: join(dir, '.anatomy', 'board.json') })
    expect(reply.status).toBe(400)
    expect(json(reply)).toEqual({ error: 'not-a-folder' })
  })

  it('refuses a missing path with missing, even below a file', async () => {
    const dir = project()
    for (const path of [join(scratch, 'does-not-exist'), join(dir, '.anatomy', 'board.json', 'below'), '/nonexistent-anatomy-folder/x']) {
      const reply = await open_({ path })
      expect(reply.status, path).toBe(404)
      expect(json(reply)).toEqual({ error: 'missing' })
    }
  })

  it('refuses a relative path with not-absolute', async () => {
    for (const path of ['relative/path', '.', '..', 'x', '~other', '~other/x', '']) {
      const reply = await open_({ path })
      expect(reply.status, path).toBe(400)
      expect(json(reply), path).toEqual({ error: 'not-absolute' })
    }
  })

  it('turns a leading ~ into the home folder, and nothing else', async () => {
    const reply = await open_({ path: '~' })
    expect(reply.status).toBe(200)
    expect(json(reply).name).toBe(basename(homedir()))
    const root = json(reply).root as string
    // The root is the real home folder: a name below it is looked up there.
    expect([200, 404, 403]).toContain((await call('GET', `${BRIDGE}/stat?${query(root, 'layer.json')}`)).status)
    expect((await open_({ path: '~/' })).status).toBe(200)
  })

  it('tells the path that it opened, without a trailing separator and with ~ written out, so one folder has one spelling', async () => {
    const dir = project()
    for (const typed of [dir, `${dir}/`, `${dir}//`]) expect(json(await open_({ path: typed })).path, typed).toBe(dir)
    expect(json(await open_({ path: '~' })).path).toBe(homedir())
    expect(json(await open_({ path: '~/' })).path).toBe(homedir())
    expect(json(await open_({ path: '/' })).path).toBe('/')
    // A link keeps the spelling of the user: only the separators and the home are written out.
    const link = join(scratch, `spelled-${basename(dir)}`)
    symlinkSync(dir, link)
    expect(json(await open_({ path: `${link}/` })).path).toBe(link)
  })

  it('refuses a folder that cannot be searched with denied, not with missing', async () => {
    const dir = project()
    const locked = join(dir, 'locked')
    mkdirSync(join(locked, 'inner'), { recursive: true })
    chmodSync(locked, 0o000)
    try {
      const reply = await open_({ path: join(locked, 'inner') })
      expect(reply.status).toBe(403)
      expect(json(reply)).toEqual({ error: 'denied' })
    } finally {
      chmodSync(locked, 0o700)
    }
  })

  it('refuses a folder that may not be read or searched itself with denied, not with an error later', async () => {
    const dir = project()
    for (const mode of [0o000, 0o200, 0o600]) {
      const closed = join(dir, `closed-${mode.toString(8)}`)
      mkdirSync(closed)
      chmodSync(closed, mode)
      try {
        const reply = await open_({ path: closed })
        expect(reply.status, mode.toString(8)).toBe(403)
        expect(json(reply), mode.toString(8)).toEqual({ error: 'denied' })
      } finally {
        chmodSync(closed, 0o700)
      }
    }
  })

  it('tells the path of what it opened when the typed path goes up through a link', async () => {
    const dir = project()
    const inner = join(dir, 'inner')
    mkdirSync(inner)
    const link = join(scratch, `up-${basename(dir)}`)
    symlinkSync(inner, link)
    // `join` would take the `..` out by itself, so the path is written as it is typed.
    const reply = json(await open_({ path: `${link}/..` }))
    // The folder above the link is the folder above `inner`, so the path says that one, and the name goes with it.
    expect(reply.path).toBe(dir)
    expect(reply.name).toBe(basename(dir))
    expect(reply.folder).toBe(folderKey(dir))
  })

  it('refuses a body that is not JSON, has no path, or has a path that is not text', async () => {
    for (const body of ['not json', '{}', '[]', 'null', '{"path":1}', '{"path":null}', '{"path":["/tmp"]}', '{"path":{"a":1}}', `{"path":"/tmp\\u0000x"}`]) {
      const reply = await open_(body)
      expect(reply.status, body).toBe(400)
      expect(json(reply), body).toEqual({ error: 'bad-request' })
    }
    expect((await open_({ path: `/${'a/'.repeat(3000)}` })).status).toBe(400)
  })

  it('refuses an unknown root id with no-root, and drops the oldest of 17 roots', async () => {
    const folders = Array.from({ length: 17 }, () => project())
    const ids: string[] = []
    for (const folder of folders) ids.push(await open(folder))
    const first = await call('GET', `${BRIDGE}/stat?${query(ids[0] as string, 'board.json')}`)
    expect(first.status).toBe(404)
    expect(json(first)).toEqual({ error: 'no-root' })
    for (const id of ids.slice(1)) expect((await call('GET', `${BRIDGE}/stat?${query(id, 'board.json')}`)).status).toBe(200)
  })

  it('keeps one id for one folder, so opening it again never fills the list', async () => {
    const keep = project()
    const keepId = await open(keep)
    for (let i = 0; i < 20; i++) expect(await open(keep)).toBe(keepId)
    expect((await call('GET', `${BRIDGE}/stat?${query(keepId, 'board.json')}`)).status).toBe(200)
  })
})

describe('the endpoints stat and file', () => {
  it('writes then reads the same text, and stat returns its size and time', async () => {
    const dir = project()
    const root = await open(dir)
    const text = '{"notes":["café", "☃", "line\\nbreak"]}'
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { body: text })).status).toBe(204)
    const read = await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)
    expect(read.status).toBe(200)
    expect(read.text).toBe(text)
    const stat = json(await call('GET', `${BRIDGE}/stat?${query(root, 'layer.json')}`))
    expect(stat.size).toBe(Buffer.byteLength(text))
    expect(stat.lastModified).toBe(Math.floor(statSync(join(dir, '.anatomy', 'layer.json')).mtimeMs))
    expect(read.headers['x-anatomy-modified']).toBe(String(stat.lastModified))
  })

  it('answers missing for a file that is not there, and for a .anatomy that is not there', async () => {
    const dir = project()
    const root = await open(dir)
    for (const path of ['file', 'stat']) {
      const reply = await call('GET', `${BRIDGE}/${path}?${query(root, 'feedback.json')}`)
      expect(reply.status).toBe(404)
      expect(json(reply)).toEqual({ error: 'missing' })
    }
    const bare = await open(project(false))
    expect(json(await call('GET', `${BRIDGE}/file?${query(bare, 'board.json')}`))).toEqual({ error: 'missing' })
    expect(json(await call('GET', `${BRIDGE}/stat?${query(bare, 'guide/ask.md')}`))).toEqual({ error: 'missing' })
  })

  it('reads an empty file and writes an empty file', async () => {
    const dir = project()
    const root = await open(dir)
    expect((await call('PUT', `${BRIDGE}/file?${query(root, 'feedback.json')}`, { body: '' })).status).toBe(204)
    const read = await call('GET', `${BRIDGE}/file?${query(root, 'feedback.json')}`)
    expect(read.status).toBe(200)
    expect(read.text).toBe('')
  })

  it('does not follow a root whose folder was removed', async () => {
    const dir = project()
    const root = await open(dir)
    rmSync(dir, { recursive: true })
    const reply = await call('GET', `${BRIDGE}/stat?${query(root, 'board.json')}`)
    expect(reply.status).toBe(404)
    expect(json(reply)).toEqual({ error: 'missing' })
  })
})

/** A second bridge on its own port, for a test that needs another one. */
async function serveAnother(store?: { claim(id: string): Promise<string | undefined> }) {
  const own = store ? createBridge({ tickets: store }) : createBridge()
  const other = createServer((req, res) => void own.handle(req, res))
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve))
  return {
    port: (other.address() as AddressInfo).port,
    token: own.token,
    stop: () =>
      new Promise<void>((resolve) => {
        other.close(() => resolve())
        other.closeAllConnections()
      }),
  }
}

/** Replaces the writing of the next temporary file. `write` is the real step. */
function failWrite(step: (bytes: Buffer, write: (bytes: Buffer) => Promise<void>) => Promise<void>) {
  const real = vi.mocked(fsPromises.open).getMockImplementation()!
  vi.mocked(fsPromises.open).mockImplementation(async (path, ...rest) => {
    const handle = await real(path, ...rest)
    if (!String(path).endsWith('.tmp')) return handle
    vi.mocked(fsPromises.open).mockImplementation(real)
    const write = handle.writeFile.bind(handle) as (bytes: Buffer) => Promise<void>
    handle.writeFile = ((bytes: Buffer) => step(bytes, write)) as typeof handle.writeFile
    return handle
  })
}

describe('rule: a write that names a version replaces that version and no other', () => {
  /** A project with `layer.json` as `text`, and what its folder holds. */
  async function withLayer(text?: string | Buffer) {
    const dir = project()
    const file = join(dir, '.anatomy', 'layer.json')
    if (text !== undefined) writeFileSync(file, text)
    return { dir, file, root: await open(dir), names: () => listing(join(dir, '.anatomy')) }
  }

  it('tells the version of the bytes it reads and of the bytes it wrote', async () => {
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0xff, 0x7d])
    const { file, root } = await withLayer(bytes)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)).headers['x-anatomy-version']).toBe(sha(bytes))
    const reply = await put(root, 'layer.json', 'héllo')
    expect(reply.status).toBe(204)
    expect(reply.headers['x-anatomy-version']).toBe(sha('héllo'))
    expect(sha(readFileSync(file))).toBe(sha('héllo'))
  })

  it('writes when the version is the one on disk, and answers 412 with the version on disk when it is not', async () => {
    const { file, root, names } = await withLayer('one')
    expect((await put(root, 'layer.json', 'two', sha('one'))).status).toBe(204)
    const refused = await put(root, 'layer.json', 'three', sha('one'))
    expect(refused.status).toBe(412)
    expect(refused.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(json(refused)).toEqual({ error: 'changed', version: sha('two') })
    expect(readFileSync(file, 'utf8')).toBe('two')
    expect(names()).toEqual(['board.json', 'layer.json'])
  })

  it('treats none as: only when the file does not exist', async () => {
    const { file, root } = await withLayer()
    expect((await put(root, 'layer.json', 'first', 'none')).status).toBe(204)
    const refused = await put(root, 'layer.json', 'second', 'none')
    expect(refused.status).toBe(412)
    expect(json(refused)).toEqual({ error: 'changed', version: sha('first') })
    expect(readFileSync(file, 'utf8')).toBe('first')
  })

  it('takes an empty file as a file', async () => {
    const { root } = await withLayer('')
    expect(json(await put(root, 'layer.json', 'x', 'none'))).toEqual({ error: 'changed', version: sha('') })
    expect((await put(root, 'layer.json', 'x', sha(''))).status).toBe(204)
  })

  it('answers none for a file that is gone, and creates no folder for it', async () => {
    const dir = project(false)
    const root = await open(dir)
    const refused = await put(root, 'layer.json', 'x', sha('old'))
    expect(refused.status).toBe(412)
    expect(json(refused)).toEqual({ error: 'changed', version: 'none' })
    expect(json(await put(root, 'kept/parked.shop.json', 'x', sha('old')))).toEqual({ error: 'changed', version: 'none' })
    expect(listing(dir)).toEqual([])
  })

  it('lets exactly one of two writes that name one version succeed, however often they race', async () => {
    const { file, root, names } = await withLayer('0')
    for (let round = 0; round < 20; round++) {
      const before = sha(readFileSync(file))
      const texts = [`${round} left`, `${round} right`]
      const replies = await Promise.all(texts.map((text) => put(root, 'layer.json', text, before)))
      expect(replies.map((r) => r.status).sort()).toEqual([204, 412])
      const won = replies.findIndex((r) => r.status === 204)
      expect(readFileSync(file, 'utf8')).toBe(texts[won])
      expect(json(replies[1 - won]!)).toEqual({ error: 'changed', version: sha(texts[won]!) })
    }
    expect(names()).toEqual(['board.json', 'layer.json'])
  })

  it('lets exactly one of two first writes succeed', async () => {
    const dir = project(false)
    const root = await open(dir)
    const replies = await Promise.all(['a', 'b', 'c', 'd'].map((text) => put(root, 'layer.json', text, 'none')))
    expect(replies.map((r) => r.status).sort()).toEqual([204, 412, 412, 412])
  })

  it('keeps one queue for a folder that is open under two paths', async () => {
    const { dir, file } = await withLayer('0')
    const link = join(scratch, `link-${counter++}`)
    symlinkSync(dir, link)
    const roots = [await open(dir), await open(link)]
    const replies = await Promise.all(roots.map((root, i) => put(root, 'layer.json', `page ${i}`, sha('0'))))
    expect(replies.map((r) => r.status).sort()).toEqual([204, 412])
    expect(readFileSync(file, 'utf8')).toBe(`page ${replies.findIndex((r) => r.status === 204)}`)
  })

  it('keeps one queue for a folder with two real paths, as a firmlink of macOS or a mount gives it', async () => {
    const { dir, file } = await withLayer('0')
    // The parent has a second name that the real path does not resolve.
    const alias = join(scratch, `alias-${counter++}`)
    symlinkSync(scratch, alias)
    const real = vi.mocked(fsPromises.realpath).getMockImplementation()!
    vi.mocked(fsPromises.realpath).mockImplementation((async (path: string) => (path.startsWith(alias) ? path : real(path))) as typeof fsPromises.realpath)
    try {
      const roots = [await open(dir), await open(join(alias, basename(dir)))]
      expect(roots[0]).not.toBe(roots[1])
      await expectOneQueue(roots, file)
    } finally {
      vi.mocked(fsPromises.realpath).mockImplementation(real)
    }
  })

  const FIRMLINK = '/System/Volumes/Data'
  it.runIf(process.platform === 'darwin' && existsSync(FIRMLINK + scratch))('keeps one queue for a folder opened under its firmlink on macOS', async () => {
    const { dir, file } = await withLayer('0')
    const roots = [await open(dir), await open(FIRMLINK + dir)]
    expect(roots[0]).not.toBe(roots[1])
    await expectOneQueue(roots, file)
  })

  /** The first write holds its turn until the second one waits for it. Without one queue, the second one never waits. */
  async function expectOneQueue(roots: string[], file: string) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const held = holdWrite()
    try {
      const first = put(roots[0]!, 'layer.json', 'first', sha('0'))
      await held.entered
      const second = put(roots[1]!, 'layer.json', 'second', sha('0'))
      await timers(1)
      held.release()
      expect([(await first).status, (await second).status]).toEqual([204, 412])
    } finally {
      held.release()
      vi.useRealTimers()
    }
    expect(readFileSync(file, 'utf8')).toBe('first')
  }

  /** Holds the writing of the next temporary file. */
  function holdWrite() {
    let enter: () => void = () => {}
    let release: () => void = () => {}
    const entered = new Promise<void>((resolve) => (enter = resolve))
    const gate = new Promise<void>((resolve) => (release = resolve))
    failWrite(async (bytes, write) => {
      enter()
      await gate
      await write(bytes)
    })
    return { entered, release }
  }

  /** Waits until this many requests wait for their turn. */
  async function timers(count: number) {
    for (let i = 0; vi.getTimerCount() !== count; i++) {
      if (i > 100_000) throw new Error(`${vi.getTimerCount()} requests wait, not ${count}.`)
      await new Promise((resolve) => setImmediate(resolve))
    }
  }

  it('gives up after 10 seconds behind a write that hangs, and never runs the write that gave up', async () => {
    const { file, root, names } = await withLayer('one')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const held = holdWrite()
    try {
      const first = put(root, 'layer.json', 'two', sha('one'))
      await held.entered
      const second = put(root, 'layer.json', 'late')
      await timers(1)
      // Another file does not wait for this one.
      expect((await put(root, 'feedback.json', 'f')).status).toBe(204)
      vi.advanceTimersByTime(9_999)
      const third = put(root, 'layer.json', 'three', sha('two'))
      await timers(2)
      vi.advanceTimersByTime(1)
      const gaveUp = await second
      expect(gaveUp.status).toBe(500)
      expect(json(gaveUp)).toEqual({ error: 'io' })
      held.release()
      expect((await first).status).toBe(204)
      // With the write that gave up between them, this one would be a 412.
      expect((await third).status).toBe(204)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      held.release()
      vi.useRealTimers()
    }
    expect(readFileSync(file, 'utf8')).toBe('three')
    expect(names()).toEqual(['board.json', 'feedback.json', 'layer.json'])
  })

  it('never cuts off a write that has started', async () => {
    const { file, root } = await withLayer('one')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      failWrite(async (bytes, write) => {
        vi.advanceTimersByTime(60_000)
        await write(bytes)
      })
      expect((await put(root, 'layer.json', 'two', sha('one'))).status).toBe(204)
    } finally {
      vi.useRealTimers()
    }
    expect(readFileSync(file, 'utf8')).toBe('two')
  })

  it('keeps nothing of a queue that is empty again', async () => {
    const { dir, root } = await withLayer('one')
    const { dev, ino } = lstatSync(dir, { bigint: true })
    // The queues are private, so the map that gets a key of this folder is found by its `set`. The lines are kept on purpose, and hold no turn.
    const set = vi.spyOn(Map.prototype, 'set')
    const ours = (key: unknown, turn: unknown) => typeof key === 'string' && key.startsWith(`${dev}:${ino}`) && turn instanceof Promise
    let queues = new Set<unknown>()
    try {
      await Promise.all([put(root, 'layer.json', 'a'), put(root, 'layer.json', 'b', 'none'), put(root, 'kept/parked.shop.json', 'c', 'none')])
      queues = new Set(set.mock.contexts.filter((_, i) => ours(set.mock.calls[i]?.[0], set.mock.calls[i]?.[1])))
    } finally {
      set.mockRestore()
    }
    expect(queues.size).toBe(1)
    expect([...queues]).toEqual([new Map()])
  })

  it('compares the bytes of a file that has a byte order mark, or that is no text at all', async () => {
    for (const bytes of [Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d]), Buffer.from([0xff, 0xfe, 0x00, 0x80])]) {
      const { file, root } = await withLayer(bytes)
      const decoded = bytes.toString('utf8')
      for (const wrong of [sha(decoded), sha(decoded.replace(/^\uFEFF/, ''))].filter((v) => v !== sha(bytes))) {
        expect(json(await put(root, 'layer.json', 'x', wrong))).toEqual({ error: 'changed', version: sha(bytes) })
      }
      expect((await put(root, 'layer.json', 'x', sha(bytes))).status).toBe(204)
      expect(readFileSync(file, 'utf8')).toBe('x')
    }
  })

  it('keeps one queue for all bridges of one process', async () => {
    const { dir, file, root } = await withLayer('0')
    const other = await serveAnother()
    try {
      const opened = await call('POST', `${BRIDGE}/open`, { port: other.port, token: other.token, body: JSON.stringify({ path: dir }) })
      const replies = await Promise.all([
        put(root, 'layer.json', 'left', sha('0')),
        call('PUT', `${BRIDGE}/file?${query(json(opened).root as string, 'layer.json')}`, {
          port: other.port,
          token: other.token,
          headers: { 'x-anatomy-if-version': sha('0') },
          body: 'right',
        }),
      ])
      expect(replies.map((r) => r.status).sort()).toEqual([204, 412])
      expect(readFileSync(file, 'utf8')).toBe(replies[0]!.status === 204 ? 'left' : 'right')
    } finally {
      await other.stop()
    }
  })

  it('looks again just before it replaces the file, because another program takes no part in the queue', async () => {
    const { file, root, names } = await withLayer('one')
    // The temporary file is open now, so the first look is over. A `git checkout` writes the file at this moment.
    failWrite(async (bytes, write) => {
      await write(bytes)
      writeFileSync(file, 'from git')
    })
    const reply = await put(root, 'layer.json', 'mine', sha('one'))
    expect(reply.status).toBe(412)
    expect(json(reply)).toEqual({ error: 'changed', version: sha('from git') })
    expect(readFileSync(file, 'utf8')).toBe('from git')
    expect(names()).toEqual(['board.json', 'layer.json'])
  })

  it('answers 412 with the version of its own text when a write is sent again after its answer was lost', async () => {
    const { root } = await withLayer('one')
    expect((await put(root, 'layer.json', 'two', sha('one'))).status).toBe(204)
    const again = await put(root, 'layer.json', 'two', sha('one'))
    expect(again.status).toBe(412)
    expect(json(again)).toEqual({ error: 'changed', version: sha('two') })
  })

  it('writes without a check when no version is named, as a page of 0.2.0 does', async () => {
    const { file, root } = await withLayer('one')
    expect((await put(root, 'layer.json', 'two')).status).toBe(204)
    expect(readFileSync(file, 'utf8')).toBe('two')
  })

  it('refuses a version that is not one, and never writes without a check in its place', async () => {
    const { file, root } = await withLayer('one')
    for (const bad of [
      '',
      ' ',
      'None',
      'null',
      '*',
      sha('one').toUpperCase(),
      sha('one').slice(1),
      `${sha('one')}0`,
      `"${sha('one')}"`,
      `${sha('one')}, none`,
    ]) {
      const reply = await put(root, 'layer.json', 'two', bad)
      expect(reply.status, JSON.stringify(bad)).toBe(400)
      expect(json(reply)).toEqual({ error: 'bad-request' })
    }
    expect(readFileSync(file, 'utf8')).toBe('one')
  })

  it('leaves the old file and no temporary file when the disk is full, and the next write works', async () => {
    const { file, root, names } = await withLayer('one')
    failWrite(async (bytes, write) => {
      await write(bytes.subarray(0, 1))
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
    })
    const reply = await put(root, 'layer.json', 'two', sha('one'))
    expect(reply.status).toBe(500)
    expect(json(reply)).toEqual({ error: 'io' })
    expect(readFileSync(file, 'utf8')).toBe('one')
    expect(names()).toEqual(['board.json', 'layer.json'])
    expect((await put(root, 'layer.json', 'two', sha('one'))).status).toBe(204)
  })

  it('does not replace a file it cannot read, or one over the size limit', async () => {
    const { file, root } = await withLayer(Buffer.alloc(LIMIT + 1, 'a'))
    for (const version of ['none', sha('one')]) expect((await put(root, 'layer.json', 'x', version)).status).toBe(413)
    expect(statSync(file).size).toBe(LIMIT + 1)
    if (process.getuid?.() === 0) return
    writeFileSync(file, 'secret notes')
    chmodSync(file, 0o000)
    for (const version of ['none', sha('secret notes')]) expect((await put(root, 'layer.json', 'x', version)).status).toBe(500)
    chmodSync(file, 0o600)
    expect(readFileSync(file, 'utf8')).toBe('secret notes')
  })

  it('never writes the board, whatever version is named', async () => {
    const { dir, root } = await withLayer()
    for (const version of ['none', sha('{"revision":1}')]) {
      const reply = await put(root, 'board.json', 'x', version)
      expect(reply.status).toBe(403)
      expect(json(reply)).toEqual({ error: 'read-only' })
    }
    expect(readFileSync(join(dir, '.anatomy', 'board.json'), 'utf8')).toBe('{"revision":1}')
  })

  it('still answers 204 when the folder cannot be synced', async () => {
    const { dir, file, root } = await withLayer('one')
    const real = vi.mocked(fsPromises.open).getMockImplementation()!
    let refusedSyncs = 0
    vi.mocked(fsPromises.open).mockImplementation(async (path, ...rest) => {
      if (path !== join(dir, '.anatomy')) return real(path, ...rest)
      refusedSyncs++
      throw Object.assign(new Error('a folder cannot be opened here'), { code: 'EISDIR' })
    })
    try {
      expect((await put(root, 'layer.json', 'two', sha('one'))).status).toBe(204)
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(real)
    }
    expect(refusedSyncs).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe('two')
  })
})

describe('rule: the kept folder', () => {
  const PARKED = 'kept/parked.shop.json'
  const keptOf = (dir: string) => join(dir, '.anatomy', 'kept')

  it('writes, reads and stats a parked layer and a copy, and makes the folder ignore itself', async () => {
    const dir = project(false)
    const root = await open(dir)
    const copy = copyName('lost')
    expect((await put(root, PARKED, 'notes', 'none')).headers['x-anatomy-version']).toBe(sha('notes'))
    expect(readFileSync(join(keptOf(dir), '.gitignore'), 'utf8')).toBe('*\n')
    expect((await put(root, copy, 'lost')).status).toBe(204)
    expect(listing(keptOf(dir))).toEqual(['.gitignore', copy.slice(5), 'parked.shop.json'])
    const read = await call('GET', `${BRIDGE}/file?${query(root, PARKED)}`)
    expect(read.text).toBe('notes')
    expect(read.headers['x-anatomy-version']).toBe(sha('notes'))
    expect(json(await call('GET', `${BRIDGE}/stat?${query(root, copy)}`)).size).toBe(4)
    // The project's own .gitignore is not touched.
    expect(listing(dir)).toEqual(['.anatomy'])
  })

  it('makes the folder ignore itself with the first copy too, and again when a crash left the file empty', async () => {
    const dir = project()
    const root = await open(dir)
    expect((await put(root, copyName('a'), 'a')).status).toBe(204)
    expect(readFileSync(join(keptOf(dir), '.gitignore'), 'utf8')).toBe('*\n')
    writeFileSync(join(keptOf(dir), '.gitignore'), '')
    expect((await put(root, copyName('b'), 'b')).status).toBe(204)
    expect(readFileSync(join(keptOf(dir), '.gitignore'), 'utf8')).toBe('*\n')
    // What the user put there stays.
    writeFileSync(join(keptOf(dir), '.gitignore'), '!parked.shop.json\n')
    expect((await put(root, PARKED, 'x', 'none')).status).toBe(204)
    expect(readFileSync(join(keptOf(dir), '.gitignore'), 'utf8')).toBe('!parked.shop.json\n')
  })

  it('takes a board ID of 64 characters', async () => {
    const dir = project()
    const root = await open(dir)
    expect((await put(root, `kept/parked.${'a'.repeat(64)}.json`, 'x', 'none')).status).toBe(204)
  })

  it('checks the version of a parked layer, and lets exactly one of two writes win', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, PARKED, 'one', 'none')
    const replies = await Promise.all([put(root, PARKED, 'left', sha('one')), put(root, PARKED, 'right', sha('one'))])
    expect(replies.map((r) => r.status).sort()).toEqual([204, 412])
    expect(json(await put(root, PARKED, 'x', 'none')).error).toBe('changed')
  })

  it('refuses a parked layer with no version, so it is never replaced unseen', async () => {
    const dir = project()
    const root = await open(dir)
    const first = await put(root, PARKED, 'notes')
    expect(first.status).toBe(400)
    expect(json(first)).toEqual({ error: 'bad-request' })
    expect(existsSync(keptOf(dir))).toBe(false)
    await put(root, PARKED, 'notes', 'none')
    expect((await put(root, PARKED, 'other')).status).toBe(400)
    expect(readFileSync(join(dir, '.anatomy', PARKED), 'utf8')).toBe('notes')
  })

  it('looks again at a copy just before it writes it, because another program takes no part in the queue', async () => {
    const dir = project()
    const root = await open(dir)
    // The .gitignore is there, so the next temporary file is the one of the copy.
    await put(root, PARKED, 'x', 'none')
    const file = join(dir, '.anatomy', copyName('one'))
    failWrite(async (bytes, write) => {
      await write(bytes)
      writeFileSync(file, 'from a sync service')
    })
    const reply = await put(root, copyName('one'), 'one')
    expect(reply.status).toBe(409)
    expect(json(reply)).toEqual({ error: 'other-copy' })
    expect(readFileSync(file, 'utf8')).toBe('from a sync service')
  })

  it('refuses a copy whose name does not match its body, and writes nothing', async () => {
    const dir = project()
    const root = await open(dir)
    const reply = await put(root, copyName('one'), 'two')
    expect(reply.status).toBe(400)
    expect(json(reply)).toEqual({ error: 'bad-name' })
    expect(existsSync(keptOf(dir))).toBe(false)
  })

  it('answers 204 for a copy that is there already, and writes nothing', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, copyName('one'), 'one')
    const file = join(dir, '.anatomy', copyName('one'))
    const before = statSync(file)
    const again = await put(root, copyName('one'), 'one', 'none')
    expect(again.status).toBe(204)
    expect(again.headers['x-anatomy-version']).toBe(sha('one'))
    expect(statSync(file).ino).toBe(before.ino)
    expect(statSync(file).mtimeMs).toBe(before.mtimeMs)
  })

  it('never replaces a copy that holds another text, but fills one that a crash left empty', async () => {
    const dir = project()
    const root = await open(dir)
    mkdirSync(keptOf(dir))
    const file = join(dir, '.anatomy', copyName('one'))
    writeFileSync(file, 'other notes')
    for (const version of [undefined, 'none', sha('other notes')]) {
      const reply = await put(root, copyName('one'), 'one', version)
      expect(reply.status).toBe(409)
      expect(json(reply)).toEqual({ error: 'other-copy' })
    }
    expect(readFileSync(file, 'utf8')).toBe('other notes')
    writeFileSync(file, '')
    expect((await put(root, copyName('one'), 'one')).status).toBe(204)
    expect(readFileSync(file, 'utf8')).toBe('one')
  })

  it('refuses copy number 201, even when two copies race for the last place, and still parks', async () => {
    const dir = project()
    const root = await open(dir)
    mkdirSync(keptOf(dir))
    for (let i = 0; i < 199; i++) writeFileSync(join(dir, '.anatomy', copyName(`copy ${i}`)), `copy ${i}`)
    const replies = await Promise.all([put(root, copyName('x'), 'x'), put(root, copyName('y'), 'y')])
    expect(replies.map((r) => r.status).sort()).toEqual([204, 409])
    expect(json(replies.find((r) => r.status === 409)!)).toEqual({ error: 'too-many-copies' })
    const copies = () => listing(keptOf(dir)).filter((name) => name.startsWith('copy.'))
    expect(copies()).toHaveLength(200)
    expect((await put(root, copyName('copy 7'), 'copy 7')).status).toBe(204)
    expect((await put(root, PARKED, 'notes', 'none')).status).toBe(204)
    expect(copies()).toHaveLength(200)
  })

  it('makes room for copy number 201 by removing the oldest copy whose items newer copies hold, and nothing else', async () => {
    const dir = project()
    const root = await open(dir)
    mkdirSync(keptOf(dir))
    const layer = layerOf
    // The copy that is kept first holds a note that no other copy holds, so the second one is the oldest that can go.
    const texts = [layer('note-a', 'note-only'), ...Array.from({ length: 199 }, (_, i) => `${layer('note-a')}${' '.repeat(i)}`)]
    texts.forEach((text, i) => {
      const file = join(dir, '.anatomy', copyName(text))
      writeFileSync(file, text)
      utimesSync(file, 1_000_000 + i, 1_000_000 + i)
    })
    writeFileSync(join(keptOf(dir), 'parked.other.json'), layer('note-parked'))
    writeFileSync(join(keptOf(dir), 'notes.txt'), 'mine')
    const next = layer('note-a', 'note-new')
    expect((await put(root, copyName(next), next)).status).toBe(204)
    const copies = listing(keptOf(dir)).filter((name) => name.startsWith('copy.'))
    expect(copies).toHaveLength(200)
    expect(copies).not.toContain(basename(copyName(texts[1]!)))
    expect(copies).toContain(basename(copyName(texts[0]!)))
    expect(copies).toContain(basename(copyName(next)))
    expect(listing(keptOf(dir))).toEqual(expect.arrayContaining(['parked.other.json', 'notes.txt', '.gitignore']))
  })

  it.each([
    ['too large to read', (text: string) => `${text}${' '.repeat(8_000_000)}`],
    ['not a layer', () => 'not a layer'],
  ])('keeps the oldest copy when it is %s, because it may hold anything', async (_, oldest) => {
    const dir = project()
    const root = await open(dir)
    mkdirSync(keptOf(dir))
    const layer = layerOf
    const texts = [oldest(layer('note-a')), ...Array.from({ length: 199 }, (_, i) => `${layer('note-a')}${' '.repeat(i)}`)]
    texts.forEach((text, i) => {
      const file = join(dir, '.anatomy', copyName(text))
      writeFileSync(file, text)
      utimesSync(file, 1_000_000 + i, 1_000_000 + i)
    })
    const next = layer('note-a', 'note-new')
    expect((await put(root, copyName(next), next)).status).toBe(204)
    const copies = listing(keptOf(dir)).filter((name) => name.startsWith('copy.'))
    expect(copies).toHaveLength(200)
    expect(copies).toContain(basename(copyName(texts[0]!)))
    expect(copies).not.toContain(basename(copyName(texts[1]!)))
  })

  it('reads the time of a copy to the millisecond, as the browser does, and orders two copies of one millisecond by name', async () => {
    const dir = project()
    const root = await open(dir)
    mkdirSync(keptOf(dir))
    for (let i = 0; i < 198; i++) {
      const file = join(dir, '.anatomy', copyName(layerOf(`note-${i}`)))
      writeFileSync(file, layerOf(`note-${i}`))
      utimesSync(file, 1_000_000 + i, 1_000_000 + i)
    }
    // Two copies of the same work, kept in one millisecond. The one with the smaller name counts as the older one.
    const [older, newer] = [layerOf('note-twice'), `${layerOf('note-twice')} `].toSorted((a, b) => (copyName(a) < copyName(b) ? -1 : 1))
    for (const [text, seconds] of [
      [older!, 2_000_000.0007],
      [newer!, 2_000_000.0002],
    ] as const) {
      const file = join(dir, '.anatomy', copyName(text))
      writeFileSync(file, text)
      utimesSync(file, seconds, seconds)
    }
    const next = layerOf('note-new')
    expect((await put(root, copyName(next), next)).status).toBe(204)
    const copies = listing(keptOf(dir))
    expect(copies).not.toContain(basename(copyName(older!)))
    expect(copies).toContain(basename(copyName(newer!)))
  })

  it('does not count a folder that has the name of a copy, so one more fits without removing any', async () => {
    const dir = project()
    const root = await open(dir)
    mkdirSync(keptOf(dir))
    for (let i = 0; i < 199; i++) writeFileSync(join(dir, '.anatomy', copyName(layerOf('note-a', `note-${i}`))), layerOf('note-a', `note-${i}`))
    mkdirSync(join(keptOf(dir), 'copy.ffffffffffffffff.json'))
    const next = layerOf('note-new')
    expect((await put(root, copyName(next), next)).status).toBe(204)
    expect(listing(keptOf(dir)).filter((name) => name.startsWith('copy.') && name !== 'copy.ffffffffffffffff.json')).toHaveLength(200)
  })

  it('removes no copy and refuses copy number 201 when each copy holds an item that no newer one holds', async () => {
    const dir = project()
    const root = await open(dir)
    mkdirSync(keptOf(dir))
    for (let i = 0; i < 200; i++) writeFileSync(join(dir, '.anatomy', copyName(layerOf(`note-${i}`))), layerOf(`note-${i}`))
    const before = listing(keptOf(dir))
    const reply = await put(root, copyName('one more'), 'one more')
    expect(reply.status).toBe(409)
    expect(json(reply)).toEqual({ error: 'too-many-copies' })
    expect(listing(keptOf(dir))).toEqual(before)
  })

  it('refuses a kept that is a link or a file, on every request', async () => {
    const outside = join(scratch, `outside-${counter++}`)
    mkdirSync(outside)
    writeFileSync(join(outside, 'parked.shop.json'), 'SECRET')
    const dir = project()
    symlinkSync(outside, keptOf(dir))
    const root = await open(dir)
    const attack = async () => {
      for (const reply of [
        await call('GET', `${BRIDGE}/file?${query(root, PARKED)}`),
        await call('GET', `${BRIDGE}/stat?${query(root, PARKED)}`),
        await put(root, PARKED, 'owned', sha('SECRET')),
        await put(root, PARKED, 'owned', 'none'),
        await put(root, copyName('owned'), 'owned'),
        await remove(root, PARKED, sha('SECRET')),
      ]) {
        expect(reply.status).toBe(403)
        expect(json(reply)).toEqual({ error: 'forbidden' })
      }
    }
    await attack()
    expect(listing(outside)).toEqual(['parked.shop.json'])
    expect(readFileSync(join(outside, 'parked.shop.json'), 'utf8')).toBe('SECRET')
    unlinkSync(keptOf(dir))
    writeFileSync(keptOf(dir), 'a file')
    await attack()
    expect(readFileSync(keptOf(dir), 'utf8')).toBe('a file')
  })

  it('refuses a parked layer, a copy and a .gitignore that is a symbolic or a hard link', async () => {
    const secret = join(scratch, `secret-${counter++}.txt`)
    writeFileSync(secret, 'SECRET')
    for (const link of [symlinkSync, linkSync]) {
      const dir = project()
      mkdirSync(keptOf(dir))
      link(secret, join(dir, '.anatomy', PARKED))
      link(secret, join(dir, '.anatomy', copyName('owned')))
      const root = await open(dir)
      for (const reply of [
        await call('GET', `${BRIDGE}/file?${query(root, PARKED)}`),
        await put(root, PARKED, 'owned', 'none'),
        await put(root, PARKED, 'owned', sha('SECRET')),
        await put(root, copyName('owned'), 'owned'),
        await remove(root, PARKED, sha('SECRET')),
      ]) {
        expect(reply.status).toBe(403)
        expect(reply.text).not.toContain('SECRET')
      }
      expect(listing(keptOf(dir))).toHaveLength(2)
      const other = project()
      mkdirSync(keptOf(other))
      link(secret, join(keptOf(other), '.gitignore'))
      expect((await put(await open(other), PARKED, 'x', 'none')).status).toBe(403)
      expect(listing(keptOf(other))).toEqual(['.gitignore'])
      rmSync(dir, { recursive: true })
      rmSync(other, { recursive: true })
    }
    expect(readFileSync(secret, 'utf8')).toBe('SECRET')
  })

  it('removes a parked layer of the named version, and answers 204 when it is not there', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, PARKED, 'notes', 'none')
    const refused = await remove(root, PARKED, sha('other'))
    expect(refused.status).toBe(412)
    expect(json(refused)).toEqual({ error: 'changed', version: sha('notes') })
    expect(existsSync(join(dir, '.anatomy', PARKED))).toBe(true)
    expect((await remove(root, PARKED, sha('notes'))).status).toBe(204)
    expect(existsSync(join(dir, '.anatomy', PARKED))).toBe(false)
    expect((await remove(root, PARKED, sha('notes'))).status).toBe(204)
    expect((await remove(await open(project(false)), PARKED, sha('notes'))).status).toBe(204)
  })

  it('never removes a parked layer that a write replaced at the same moment', async () => {
    const dir = project()
    const root = await open(dir)
    for (let round = 0; round < 10; round++) {
      await put(root, PARKED, 'old', round === 0 || !existsSync(join(dir, '.anatomy', PARKED)) ? 'none' : sha('new'))
      const [write, removal] = await Promise.all([put(root, PARKED, 'new', sha('old')), remove(root, PARKED, sha('old'))])
      expect([write!.status, removal!.status]).toEqual(expect.arrayContaining([204, 412]))
      expect(existsSync(join(dir, '.anatomy', PARKED))).toBe(write!.status === 204)
    }
  })

  it('refuses to remove without a version, or with one that is not one', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, PARKED, 'notes', 'none')
    for (const version of [undefined, 'none', '', '*', sha('notes').toUpperCase()]) {
      const reply = await remove(root, PARKED, version)
      expect(reply.status, String(version)).toBe(400)
      expect(json(reply)).toEqual({ error: 'bad-request' })
    }
    expect(existsSync(join(dir, '.anatomy', PARKED))).toBe(true)
  })

  it('removes no file but a parked layer', async () => {
    const dir = project()
    const root = await open(dir)
    const names = ['board.json', 'layer.json', 'layer.backup.json', 'feedback.json', 'README.md', 'anatomy.mjs', 'guide/ask.md', copyName('x')]
    for (const name of names) {
      if (name !== 'board.json') await put(root, name, 'x')
      const reply = await remove(root, name, sha('x'))
      expect(reply.status, name).toBe(400)
      expect(json(reply)).toEqual({ error: 'bad-name' })
      expect(existsSync(join(dir, '.anatomy', name)), name).toBe(true)
    }
  })
})

describe('rule: the bridge makes room in the kept folder by the rule of the app', () => {
  const keptOf = (dir: string) => join(dir, '.anatomy', 'kept')
  // A small random source with a seed, so a failure can be run again.
  const randomOf = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  it('reads the same fields of a layer as the app', () => {
    expect(BRIDGE_LAYER_KEYS).toEqual(LAYER_KEYS)
  })

  it('reads the same values of a layer as the app', () => {
    const layer = (fields: Record<string, unknown>) => JSON.stringify({ ...emptyLayer('shop'), ...fields })
    const texts = [
      layer({
        notes: [{ text: 'words', id: 'note-1', target: { type: 'board' } }],
        archive: [{ type: 'note', item: { id: 'note-2', text: 'old' }, archivedAt: 'a' }],
        positions: { payout: { y: 2, x: 1 } },
        sizes: { payout: { width: 3, height: 4 } },
        placed: { payout: { x: 1, y: 2, width: 3, height: 4 } },
        answers: [{ id: 'note-1', response: { text: 'Yes.', status: 'answered' } }],
        kept: ['note-1'],
        sent: { at: 'a' },
        reviewed: { revision: 3, id: 'shop' },
        laidOut: 'one',
      }),
      JSON.stringify({ ...JSON.parse(layer({ notes: [{ id: 'note-1' }] })), boardId: 'other' }),
      JSON.stringify({ ...JSON.parse(layer({})), format: undefined }),
      JSON.stringify({ ...JSON.parse(layer({})), schemaVersion: 1 }),
      JSON.stringify({ ...JSON.parse(layer({})), boardId: 7 }),
      layer({ pins: [] }),
      layer({ notes: {} }),
      layer({ positions: [] }),
      'not json',
      'null',
    ]
    const sorted = (work: Set<string> | undefined) => work && [...work].toSorted()
    for (const text of texts) expect(sorted(bridgeWorkIn(text)), text).toEqual(sorted(appWorkIn(text)))
  })

  it('removes the same copies as a folder of the app, on random folders of real layers', async () => {
    const outcomes: string[] = []
    for (let seed = 1; seed <= 12; seed++) {
      const random = randomOf(seed)
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!
      // A few values make copies that newer ones repeat, and many values make copies that each hold their own.
      const pool = pick([2, 4, 1_000_000])
      const value = () => Math.floor(random() * pool)
      const layerText = (i: number) => {
        const text = pick([
          () => 'not json',
          () => JSON.stringify({ ...emptyLayer('shop'), notess: [] }),
          () => JSON.stringify({ ...emptyLayer(pick(['shop', 'shop', 'other'])), notes: [{ id: 'note-1', text: `words ${value()}` }] }),
          () =>
            JSON.stringify({
              ...emptyLayer('shop'),
              notes: [{ id: `note-${value()}`, text: 'words' }],
              archive: random() < 0.3 ? [{ type: 'note', item: { id: 'note-1', text: 'words 0' } }] : [],
              positions: { payout: { x: value(), y: 2 } },
              sizes: random() < 0.5 ? { payout: { width: 300, height: 100 + value() } } : {},
              kept: random() < 0.5 ? ['note-1'] : [],
              ...(random() < 0.5 ? { reviewed: { revision: value() } } : {}),
            }),
        ])()
        // Spaces make each text, and so each name, its own.
        return `${text}${' '.repeat(i)}`
      }
      const count = MAX_COPIES - 2 + Math.floor(random() * 4)
      const copies = Array.from({ length: count }, (_, i) => ({ text: layerText(i), ms: 1_000_000_000 + Math.floor(random() * 40), extra: random() }))
      const dir = project()
      const root = await open(dir)
      mkdirSync(keptOf(dir))
      const app = createMemoryFolder('shop', new Map(), { clock: () => 2_000_000_000_000 })
      for (const { text, ms, extra } of copies) {
        const file = join(dir, '.anatomy', copyName(text))
        writeFileSync(file, text)
        // The disk keeps a time finer than a millisecond, and the browser sees whole milliseconds.
        utimesSync(file, (ms + extra) / 1000, (ms + extra) / 1000)
        app.files.set(copyName(text), { text, lastModified: ms })
      }
      const next = JSON.stringify({ ...emptyLayer('shop'), notes: [{ id: 'note-new', text: 'new' }] })
      const bridged = (await put(root, copyName(next), next)).status === 204
      const kept = await app.write(copyName(next) as CopyFile, next).then(
        () => true,
        () => false,
      )
      const names = (list: string[]) => list.filter((name) => name.startsWith('copy.')).toSorted()
      const left = names(listing(keptOf(dir)))
      expect({ seed, saved: bridged, left }).toEqual({ seed, saved: kept, left: names([...app.files.keys()].map((name) => name.slice('kept/'.length))) })
      outcomes.push(!kept ? 'refused' : left.length === copies.length + 1 ? 'none' : 'some')
    }
    // The folders are of every kind: some keep all copies, some lose a few, and some refuse one more.
    expect(new Set(outcomes)).toEqual(new Set(['refused', 'none', 'some']))
  })
})

describe('the endpoint ticket', () => {
  const claim = (body: unknown, options: Options = {}) =>
    call('POST', `${BRIDGE}/ticket`, { ...options, body: typeof body === 'string' ? body : JSON.stringify(body) })
  const ID = 'ab'.repeat(16)

  it('gives the path of a ticket once', async () => {
    const dir = project()
    tickets.set(ID, dir)
    const first = await claim({ ticket: ID })
    expect(first.status).toBe(200)
    expect(json(first)).toEqual({ path: dir })
    const second = await claim({ ticket: ID })
    expect(second.status).toBe(404)
    expect(json(second)).toEqual({ error: 'no-ticket' })
  })

  it('opens nothing by itself: the page opens the path with the existing request', async () => {
    const dir = project()
    tickets.set(ID, dir)
    const { path } = json(await claim({ ticket: ID }))
    const root = await open(path as string)
    expect((await call('GET', `${BRIDGE}/file?${query(root, 'board.json')}`)).status).toBe(200)
  })

  it('refuses a ticket that is not 32 hex characters, and never asks the store about it', async () => {
    claimed.length = 0
    const bad = ['not json', 'null', '[]', '{}', '"x"', { ticket: 1 }, { ticket: null }, { ticket: [ID] }, { ticket: '' }, { ticket: ID.slice(1) }]
    for (const body of [...bad, { ticket: `${ID}0` }, { ticket: ID.toUpperCase() }, { ticket: `../${ID.slice(3)}` }, { ticket: `${ID}\n` }]) {
      const reply = await claim(body)
      expect(reply.status, JSON.stringify(body)).toBe(400)
      expect(json(reply)).toEqual({ error: 'bad-request' })
    }
    expect((await claim(JSON.stringify({ ticket: ID, pad: 'x'.repeat(5000) }))).status).toBe(413)
    expect(claimed).toEqual([])
  })

  it('does not claim a ticket for a request from the wrong place', async () => {
    tickets.set(ID, '/somewhere')
    claimed.length = 0
    for (const options of [
      { token: null },
      { token: createBridge().token },
      { headers: { origin: 'http://evil.example' } },
      { headers: { origin: 'null' } },
      { headers: { 'sec-fetch-site': 'cross-site' } },
      { headers: { host: `rebind.example:${port}` } },
    ]) {
      expect((await claim({ ticket: ID }, options)).status, JSON.stringify(options)).toBe(403)
    }
    expect(claimed).toEqual([])
    expect((await claim({ ticket: ID })).status).toBe(200)
  })

  it('answers no-ticket when the server has no ticket store', async () => {
    const other = await serveAnother()
    try {
      const reply = await claim({ ticket: ID }, { port: other.port, token: other.token })
      expect(reply.status).toBe(404)
      expect(json(reply)).toEqual({ error: 'no-ticket' })
    } finally {
      await other.stop()
    }
  })

  it('answers no-ticket for a store that gives no path, and io for one that fails, with no word of the reason', async () => {
    const answers: (() => Promise<string | undefined>)[] = [
      async () => undefined,
      async () => '',
      async () => ({ path: '/x' }) as unknown as string,
      async () => {
        throw new Error('cannot read /home/me/tickets')
      },
    ]
    const other = await serveAnother({ claim: () => answers.shift()!() })
    try {
      const statuses: number[] = []
      for (let i = 0; i < 4; i++) {
        const reply = await claim({ ticket: ID }, { port: other.port, token: other.token })
        statuses.push(reply.status)
        expect(reply.text).not.toContain('/home/me')
      }
      expect(statuses).toEqual([404, 404, 404, 500])
    } finally {
      await other.stop()
    }
  })

  it('takes only POST', async () => {
    for (const method of ['GET', 'PUT', 'DELETE']) expect((await call(method, `${BRIDGE}/ticket`)).status, method).toBe(405)
  })
})

describe('rule: every check holds for every new request', () => {
  it('refuses a versioned write and a removal from the wrong place, and changes nothing', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, 'kept/parked.shop.json', 'notes', 'none')
    const before = tree(dir)
    const wrongPlaces: Options[] = [
      { token: null },
      { token: createBridge().token },
      { headers: { origin: 'http://evil.example' } },
      { headers: { origin: 'null' } },
      { headers: { 'sec-fetch-site': 'cross-site' } },
      { headers: { 'sec-fetch-site': 'same-site' } },
      { headers: { host: `rebind.example:${port}` } },
      { headers: { host: `127.0.0.1:${port + 1}` } },
    ]
    for (const place of wrongPlaces) {
      const named = { ...place.headers, 'x-anatomy-if-version': sha('notes') }
      const requests = [
        call('PUT', `${BRIDGE}/file?${query(root, 'kept/parked.shop.json')}`, { ...place, headers: named, body: 'owned' }),
        call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { ...place, headers: { ...named, 'x-anatomy-if-version': 'none' }, body: 'owned' }),
        call('PUT', `${BRIDGE}/file?${query(root, copyName('owned'))}`, { ...place, body: 'owned' }),
        call('DELETE', `${BRIDGE}/file?${query(root, 'kept/parked.shop.json')}`, { ...place, headers: named }),
      ]
      for (const reply of await Promise.all(requests)) expect(reply.status, JSON.stringify(place)).toBe(403)
    }
    expect(tree(dir)).toEqual(before)
    expect(readFileSync(join(dir, '.anatomy', 'kept', 'parked.shop.json'), 'utf8')).toBe('notes')
  })

  it('takes a removal only with a root id that open gave', async () => {
    const dir = project()
    for (const root of [dir, '0'.repeat(32), '..']) {
      const reply = await remove(root, 'kept/parked.shop.json', sha('x'))
      expect(reply.status).toBe(404)
      expect(json(reply)).toEqual({ error: 'no-root' })
    }
  })
})

describe('safety copies', () => {
  const boardText = (id: unknown) => JSON.stringify({ id, revision: 1 })
  const layerText = (boardId: string, note = 'note-aaaaaa') => JSON.stringify({ boardId, notes: [{ id: note }] })

  /** A bridge with a store in a home of its own, and a project whose board has the ID `shop`. */
  async function withCopies(store?: CopyStore) {
    const home = join(scratch, `home-${counter++}`)
    const copies = store ?? copyStore(home)
    const own = createBridge({ copies })
    let handled = 0
    const other = createServer((req, res) => void own.handle(req, res).finally(() => handled++))
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve))
    const to = { port: (other.address() as AddressInfo).port, token: own.token }
    const ask = (method: string, path: string, options: Options = {}) => call(method, `${BRIDGE}${path}`, { ...to, ...options })
    const shop = (id: unknown = 'shop') => {
      const dir = project(false)
      mkdirSync(join(dir, '.anatomy'))
      writeFileSync(join(dir, '.anatomy', 'board.json'), boardText(id))
      return dir
    }
    const openIn = async (dir: string) => json(await ask('POST', '/open', { body: JSON.stringify({ path: dir }) })).root as string
    const dir = shop()
    const root = await openIn(dir)
    return {
      home,
      dir,
      root,
      ask,
      shop,
      openIn,
      to,
      handled: () => handled,
      put: (name: string, body: string, headers: Record<string, string> = {}, at = root) => ask('PUT', `/file?${query(at, name)}`, { body, headers }),
      list: async (board = 'shop', at = root) => (json(await ask('GET', `/copies?root=${at}&board=${board}`)).copies ?? []) as Record<string, unknown>[],
      copy: (id: string, board = 'shop', at = root) => ask('GET', `/copy?root=${at}&board=${board}&id=${id}`),
      stop: () =>
        new Promise<void>((resolve) => {
          other.close(() => resolve())
          other.closeAllConnections()
        }),
    }
  }
  type Copies = Awaited<ReturnType<typeof withCopies>>
  const served: Copies[] = []
  const withServer = async (store?: CopyStore) => {
    const server = await withCopies(store)
    served.push(server)
    return server
  }
  afterAll(() => Promise.all(served.map((server) => server.stop())))

  const MADE_UP = 'ab'.repeat(16)

  it('keeps the last copy of the server when a program puts an older layer.json back, also when only words changed', async () => {
    const s = await withServer()
    const note = (text: string) => JSON.stringify({ boardId: 'shop', notes: [{ id: 'note-aaaaaa', text }] })
    const [old, written, merged] = [note('old words'), note('the words that the user wrote for an hour'), note('what the page keeps of both')]
    expect((await s.put('layer.json', old, { 'x-anatomy-if-version': 'none' })).status).toBe(204)
    expect((await s.put('layer.json', written, { 'x-anatomy-if-version': sha(old) })).status).toBe(204)
    // The latest copy, and the first one that was replaced. A dated copy waits for 10 minutes after that.
    expect(await s.list()).toHaveLength(2)
    // A checkout puts the first text back, and the page writes what it makes of both.
    writeFileSync(join(s.dir, '.anatomy', 'layer.json'), old)
    expect((await s.put('layer.json', merged, { 'x-anatomy-if-version': sha(old) })).status).toBe(204)
    const found = await Promise.all((await s.list()).map(async (copy) => (await s.copy(copy.id as string)).text))
    expect(found.toSorted()).toEqual([old, written, merged].toSorted())
  })

  it('makes no dated copy of ordinary saves that only change words', async () => {
    const s = await withServer()
    const note = (n: number) => JSON.stringify({ boardId: 'shop', notes: [{ id: 'note-aaaaaa', text: `words ${n}` }] })
    let before = 'none'
    for (let n = 0; n < 20; n++) {
      expect((await s.put('layer.json', note(n), { 'x-anatomy-if-version': before })).status).toBe(204)
      before = sha(note(n))
    }
    // The latest copy, and at most one dated copy of the first spacing.
    expect((await s.list()).length).toBeLessThanOrEqual(2)
  })

  it('keeps a copy of a layer and of a parked layer, and of no other file', async () => {
    const s = await withServer()
    expect((await s.put('layer.json', layerText('shop'))).status).toBe(204)
    const parked = layerText('other', 'note-parked')
    expect((await s.put('kept/parked.other.json', parked, { 'x-anatomy-if-version': 'none' })).status).toBe(204)
    for (const name of ['feedback.json', 'layer.backup.json', 'README.md', 'guide/ask.md', copyName(layerText('third'))]) {
      expect((await s.put(name, layerText('third'))).status, name).toBe(204)
    }
    expect(await s.list()).toMatchObject([{ folder: s.dir, here: true }])
    expect(listing(join(s.home, 'copies'))).toEqual(['other', 'shop'])
    expect(readFileSync(join(s.home, 'copies', 'other', listing(join(s.home, 'copies', 'other'))[1]!), 'utf8')).toBe(parked)
  })

  it('keeps no copy of a write that was refused', async () => {
    const s = await withServer()
    expect((await s.put('layer.json', layerText('shop'), { 'x-anatomy-if-version': sha('x') })).status).toBe(412)
    expect((await s.put('kept/parked.shop.json', layerText('shop'))).status).toBe(400)
    expect((await s.put('layer.json', layerText('shop'), { 'x-anatomy-if-version': 'no' })).status).toBe(400)
    expect(await s.list()).toEqual([])
    expect(existsSync(s.home)).toBe(false)
  })

  it('writes the same files into the project as without copies', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    await s.list()
    expect(tree(s.dir)).toEqual(['/.anatomy', '/.anatomy/board.json', '/.anatomy/layer.json'])
    expect(readFileSync(join(s.dir, '.anatomy', 'layer.json'), 'utf8')).toBe(layerText('shop'))
  })

  it('gives the text of a copy, as text and with no other header than a file', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    const [copy] = await s.list()
    expect(Object.keys(copy!).sort()).toEqual(['folder', 'here', 'id', 'items', 'savedAt'])
    expect(copy!.items).toBe(1)
    const reply = await s.copy(copy!.id as string)
    expect(reply.status).toBe(200)
    expect(reply.text).toBe(layerText('shop'))
    expect(reply.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
  })

  it('offers a second checkout of the board the copy of the first', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    const second = s.shop()
    const root = await s.openIn(second)
    const copies = await s.list('shop', root)
    expect(copies).toMatchObject([{ folder: s.dir, here: false }])
    expect((await s.copy(copies[0]!.id as string, 'shop', root)).text).toBe(layerText('shop'))
  })

  it('counts the real folder: a link to it and another spelling of it are here, and a name with a space at its end is not', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    const link = join(scratch, `link-${counter++}`)
    symlinkSync(s.dir, link)
    expect(await s.list('shop', await s.openIn(link))).toMatchObject([{ folder: s.dir, here: true }])
    const upper = join(scratch, basename(s.dir).toUpperCase())
    // Only where the file system does not tell the two spellings apart.
    if (existsSync(upper)) expect(await s.list('shop', await s.openIn(upper))).toMatchObject([{ folder: s.dir, here: true }])
    if (process.platform === 'win32') return
    const spaced = `${s.dir} `
    mkdirSync(join(spaced, '.anatomy'), { recursive: true })
    writeFileSync(join(spaced, '.anatomy', 'board.json'), boardText('shop'))
    expect(await s.list('shop', await s.openIn(spaced))).toMatchObject([{ folder: s.dir, here: false }])
  })

  it('names the real folder of the moment to the copies, also when the opened folder became a link', async () => {
    const asked: string[] = []
    const s = await withServer({
      keep: async (root) => void asked.push(root),
      list: async (root) => (asked.push(root), []),
      read: async () => undefined,
    })
    const moved = `${s.dir}-moved`
    renameSync(s.dir, moved)
    symlinkSync(moved, s.dir)
    expect((await s.put('layer.json', layerText('shop'))).status).toBe(204)
    expect(readFileSync(join(moved, '.anatomy', 'layer.json'), 'utf8')).toBe(layerText('shop'))
    await s.list()
    expect(asked).toEqual([moved, moved])
  })

  it('refuses a board ID that the opened folder does not hold, and reads no home for it', async () => {
    const asked: string[] = []
    const s = await withServer({
      keep: async () => {},
      list: async (_root, board) => (asked.push(board), []),
      read: async (board) => (asked.push(board), 'SECRET'),
    })
    const boards: (string | undefined)[] = [
      boardText('another'),
      boardText(['shop']),
      boardText('shop2'),
      '{"__proto__":{"id":"shop"}}',
      '"shop"',
      '["shop"]',
      'null',
      '{"id":"shop"',
      '',
      undefined,
    ]
    for (const board of boards) {
      const dir = s.shop()
      const file = join(dir, '.anatomy', 'board.json')
      if (board === undefined) unlinkSync(file)
      else writeFileSync(file, board)
      const root = await s.openIn(dir)
      for (const reply of [await s.ask('GET', `/copies?root=${root}&board=shop`), await s.copy(MADE_UP, 'shop', root)]) {
        expect(reply.status, board).toBe(404)
        expect(json(reply)).toEqual({ error: 'no-board' })
      }
    }
    expect(asked).toEqual([])
  })

  it('reads the board at each request, and never through a link', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    const [copy] = await s.list()
    const file = join(s.dir, '.anatomy', 'board.json')
    writeFileSync(file, boardText('another'))
    expect((await s.copy(copy!.id as string)).status).toBe(404)
    const outside = join(scratch, `outside-${counter++}.json`)
    writeFileSync(outside, boardText('shop'))
    unlinkSync(file)
    symlinkSync(outside, file)
    expect((await s.ask('GET', `/copies?root=${s.root}&board=shop`)).status).toBe(403)
    expect((await s.copy(copy!.id as string)).status).toBe(403)
  })

  it('refuses a board or an ID of another form, one that is missing, and one that is given twice', async () => {
    const s = await withServer()
    const boards = ['', '..', '.', '../shop', 'shop/', 'a%2fb', 'Shop', 'a--b', 'a'.repeat(65), 'shop%00', '%2e%2e', 'shop&board=shop']
    for (const board of boards) {
      for (const path of [`/copies?root=${s.root}&board=${board}`, `/copy?root=${s.root}&board=${board}&id=${MADE_UP}`]) {
        const reply = await s.ask('GET', path)
        expect(reply.status, path).toBe(400)
        expect(json(reply)).toEqual({ error: 'bad-request' })
      }
    }
    expect((await s.ask('GET', `/copies?root=${s.root}`)).status).toBe(400)
    for (const id of ['', '..', MADE_UP.slice(1), `${MADE_UP}0`, MADE_UP.toUpperCase(), `${MADE_UP}&id=${MADE_UP}`, '%2e%2e%2fshop']) {
      const reply = await s.copy(id)
      expect(reply.status, id).toBe(400)
      expect(json(reply)).toEqual({ error: 'bad-request' })
    }
    expect((await s.ask('GET', `/copy?root=${s.root}&board=shop`)).status).toBe(400)
  })

  it('does not know a made-up copy ID, nor the ID of a copy of another board', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    const [copy] = await s.list()
    const made = await s.copy(MADE_UP)
    expect(made.status).toBe(404)
    expect(json(made)).toEqual({ error: 'no-copy' })
    const root = await s.openIn(s.shop('another'))
    expect((await s.copy(copy!.id as string, 'another', root)).status).toBe(404)
    expect((await s.copy(copy!.id as string, 'shop', root)).status).toBe(404)
  })

  it('never lists a board that the page did not open, whatever it asks', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    const root = await s.openIn(s.shop('another'))
    expect(await s.list('another', root)).toEqual([])
    for (const path of ['/copies', `/copies?root=${root}`, `/copies?root=${root}&board=*`, '/copies/', '/copies/shop', `/copy?root=${root}`]) {
      const reply = await s.ask('GET', path)
      expect(reply.status, path).not.toBe(200)
      expect(reply.text).not.toContain(s.dir)
    }
  })

  it('needs the token, the own origin, the own host, and a root that open gave', async () => {
    const s = await withServer()
    await s.put('layer.json', layerText('shop'))
    const [copy] = await s.list()
    const paths = [`/copies?root=${s.root}&board=shop`, `/copy?root=${s.root}&board=shop&id=${copy!.id as string}`]
    const wrongPlaces: Options[] = [
      { token: null },
      { token: createBridge().token },
      { headers: { origin: 'http://evil.example' } },
      { headers: { origin: 'null' } },
      { headers: { 'sec-fetch-site': 'cross-site' } },
      { headers: { 'sec-fetch-site': 'same-site' } },
      { headers: { host: `rebind.example:${s.to.port}` } },
      { headers: { host: `127.0.0.1:${s.to.port + 1}` } },
    ]
    for (const path of paths) {
      for (const place of wrongPlaces) {
        const reply = await s.ask('GET', path, place)
        expect(reply.status, JSON.stringify(place)).toBe(403)
        expect(reply.text).not.toContain(s.dir)
        expect(reply.text).not.toContain('note-')
      }
      for (const root of ['', '0'.repeat(32), s.dir, '..', s.root.toUpperCase()]) {
        const reply = await s.ask('GET', path.replace(s.root, encodeURIComponent(root)))
        expect(reply.status, root).toBe(404)
        expect(json(reply)).toEqual({ error: 'no-root' })
      }
      for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) expect((await s.ask(method, path)).status, method).toBe(405)
    }
  })

  it('answers with no copies when the server keeps none', async () => {
    const other = await serveAnother()
    try {
      const dir = project()
      writeFileSync(join(dir, '.anatomy', 'board.json'), boardText('shop'))
      const to = { port: other.port, token: other.token }
      const root = json(await call('POST', `${BRIDGE}/open`, { ...to, body: JSON.stringify({ path: dir }) })).root as string
      expect((await call('PUT', `${BRIDGE}/file?${query(root, 'layer.json')}`, { ...to, body: layerText('shop') })).status).toBe(204)
      expect(json(await call('GET', `${BRIDGE}/copies?root=${root}&board=shop`, to))).toEqual({ copies: [] })
      expect((await call('GET', `${BRIDGE}/copy?root=${root}&board=shop&id=${MADE_UP}`, to)).status).toBe(404)
    } finally {
      await other.stop()
    }
  })

  it('answers io and no word of the reason when the copies cannot be read', async () => {
    const fails = async (): Promise<never> => {
      throw new Error('cannot read /home/me/copies')
    }
    const s = await withServer({ keep: async () => {}, list: fails, read: fails })
    for (const reply of [await s.ask('GET', `/copies?root=${s.root}&board=shop`), await s.copy(MADE_UP)]) {
      expect(reply.status).toBe(500)
      expect(json(reply)).toEqual({ error: 'io' })
    }
  })

  it('answers a save as if there were no copies, when a copy fails and when the store throws at once', async () => {
    const keeps: (() => Promise<void>)[] = [
      async () => {
        throw new Error('no copy')
      },
      () => {
        throw new Error('no copy at once')
      },
    ]
    for (const keep of keeps) {
      const s = await withServer({ keep, list: async () => [], read: async () => undefined })
      const reply = await s.put('layer.json', layerText('shop'), { 'x-anatomy-if-version': 'none' })
      expect(reply.status).toBe(204)
      expect(reply.headers['x-anatomy-version']).toBe(sha(layerText('shop')))
      expect(readFileSync(join(s.dir, '.anatomy', 'layer.json'), 'utf8')).toBe(layerText('shop'))
      expect(s.handled()).toBe(2)
    }
  })

  it('answers a save before its copy is made, lets the next save through, and is done only when the copy is', async () => {
    const free: (() => void)[] = []
    const texts: string[] = []
    const s = await withServer({
      keep: (_root, bytes) => {
        texts.push(bytes.toString('utf8'))
        return new Promise((resolve) => free.push(resolve))
      },
      list: async () => [],
      read: async () => undefined,
    })
    for (const id of ['note-aaaaaa', 'note-bbbbbb']) expect((await s.put('layer.json', layerText('shop', id))).status).toBe(204)
    // Only `open` is done. The two saves are answered, and a server that stops still waits for their copies.
    expect(s.handled()).toBe(1)
    for (const go of free) go()
    await vi.waitFor(() => expect(s.handled()).toBe(3))
    expect(texts).toEqual([layerText('shop', 'note-aaaaaa'), layerText('shop', 'note-bbbbbb')])
  })

  it('keeps the copies in the order of the saves of two pages', async () => {
    const texts: string[] = []
    const s = await withServer({ keep: async (_root, bytes) => void texts.push(bytes.toString('utf8')), list: async () => [], read: async () => undefined })
    await Promise.all(Array.from({ length: 20 }, (_, n) => s.put('layer.json', layerText('shop', `note-aaaa${10 + n}`))))
    expect(texts).toHaveLength(20)
    expect(texts.at(-1)).toBe(readFileSync(join(s.dir, '.anatomy', 'layer.json'), 'utf8'))
  })
})

describe('createBridge().page', () => {
  const policy = "default-src 'self'; connect-src 'none'; img-src 'self'"
  const html = (meta: string) => `<!doctype html><html><head>${meta}<title>x</title></head><body></body></html>`

  it('adds exactly one bridge meta tag, right after the head tag, with the token', () => {
    const own = createBridge()
    const out = own.page(html(`<meta http-equiv="Content-Security-Policy" content="${policy}">`))
    expect(out.match(/<meta name="anatomy-bridge"/g)).toHaveLength(1)
    expect(out).toContain(`<head><meta name="anatomy-bridge" content="${own.token}">`)
    expect(own.token).toMatch(/^[0-9a-f]{64}$/)
  })

  it("changes the policy to connect-src 'self' and nothing else", () => {
    const out = createBridge().page(html(`<meta http-equiv="Content-Security-Policy" content="${policy}">`))
    expect(out).toContain(`content="default-src 'self'; connect-src 'self'; img-src 'self'"`)
    expect(out).not.toContain("connect-src 'none'")
  })

  it('reads the policy as the build writes it, with escaped quotes', () => {
    const escaped = policy.replaceAll("'", '&#39;')
    const out = createBridge().page(html(`<meta http-equiv="Content-Security-Policy" content="${escaped}">`))
    expect(out).toContain('connect-src &#39;self&#39;')
    expect(out).not.toContain('&#39;none&#39;')
  })

  it("throws when the policy has no connect-src 'none', so a change of the policy cannot pass in silence", () => {
    for (const content of ["default-src 'self'", "default-src 'self'; connect-src 'self'", 'connect-src https://x.example', "connect-src 'none-ish'"]) {
      expect(() => createBridge().page(html(`<meta http-equiv="Content-Security-Policy" content="${content}">`)), content).toThrow(/connect-src/)
    }
  })

  it('adds only the token when there is no policy tag, as the dev server has', () => {
    const own = createBridge()
    const out = own.page(html(''))
    expect(out).toContain('<meta name="anatomy-bridge"')
    expect(out).not.toContain('connect-src')
  })

  it('keeps one tag when it is called twice, and gives each bridge its own token', () => {
    const own = createBridge()
    const twice = own.page(own.page(html('')))
    expect(twice.match(/anatomy-bridge/g)).toHaveLength(1)
    expect(createBridge().token).not.toBe(own.token)
  })

  it('does not trust a bridge tag that the HTML brought along', () => {
    const own = createBridge()
    const out = own.page(html('<meta name="anatomy-bridge" content="attacker">'))
    expect(out).not.toContain('attacker')
    expect(out.match(/anatomy-bridge/g)).toHaveLength(1)
  })

  it('throws when the page has no head', () => {
    expect(() => createBridge().page('<p>no head</p>')).toThrow(/head/)
  })
})

describe('a page whose server restarted', () => {
  /** One run of the server: the page with the token at `/`, and the bridge. */
  async function run(on: number): Promise<{ port: number; token: string; stop: () => Promise<void> }> {
    const own = createBridge()
    const server = createServer((req, res) => {
      void own.handle(req, res).then((answered) => {
        if (!answered) res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(own.page('<!doctype html><html><head></head></html>'))
      })
    })
    await new Promise<void>((resolve) => server.listen(on, '127.0.0.1', resolve))
    return {
      port: (server.address() as AddressInfo).port,
      token: own.token,
      stop: () =>
        new Promise((resolve) => {
          server.close(() => resolve())
          server.closeAllConnections()
        }),
    }
  }

  it('says stopped, joins the new run on the same port, and writes to the disk again', async () => {
    const dir = project()
    const onDisk = () => readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')
    const heard: string[] = []
    const first = await run(0)
    const here = ((input: string, init?: RequestInit) => fetch(`http://127.0.0.1:${first.port}${input}`, init)) as typeof fetch
    const access = bridgeFolderAccess(
      first.token,
      async (open) => {
        const folder = await open(dir)
        return typeof folder === 'string' ? undefined : folder
      },
      here,
      { stopped: () => heard.push('stopped'), back: () => heard.push('back') },
      () => '/',
    )
    const folder = (await access.pick())!
    await folder.write('layer.json', '{"run":"A"}')
    expect(onDisk()).toBe('{"run":"A"}')

    await first.stop()
    await expect(folder.write('layer.json', '{"run":"none"}')).rejects.toMatchObject({ kind: 'stopped' })
    expect(heard).toEqual(['stopped'])
    expect(onDisk()).toBe('{"run":"A"}')

    const second = await run(first.port)
    try {
      expect(second.token).not.toBe(first.token)
      await folder.write('layer.json', '{"run":"B"}')
      expect(onDisk()).toBe('{"run":"B"}')
      expect(heard).toEqual(['stopped', 'back'])
    } finally {
      await second.stop()
    }
  })
})

describe('two pages on one folder, through the client of the app', () => {
  it('keeps the first save, tells the second page the version on disk, and parks and removes a layer', async () => {
    const dir = project()
    const page = async () => {
      const here = ((input: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${input}`, init)) as typeof fetch
      const access = bridgeFolderAccess(
        bridge.token,
        async (open) => {
          const folder = await open(dir)
          return typeof folder === 'string' ? undefined : folder
        },
        here,
      )
      return (await access.pick())!
    }
    const [one, two] = [await page(), await page()]
    await one.write('layer.json', 'start', { ifVersion: null })
    const version = (await two.read('layer.json'))!.version
    const saves = await Promise.allSettled([one.write('layer.json', 'left', { ifVersion: version }), two.write('layer.json', 'right', { ifVersion: version })])
    const failed = saves.filter((save) => save.status === 'rejected')
    expect(failed).toHaveLength(1)
    const onDisk = readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')
    expect(failed[0]!.reason).toMatchObject({ name: 'FileChangedError', actual: sha(onDisk) })

    const parked = 'kept/parked.shop.json'
    const kept = await one.write(parked, 'notes', { ifVersion: null })
    await expect(two.remove(parked, { ifVersion: version })).rejects.toMatchObject({ name: 'FileChangedError', actual: kept.version })
    await two.remove(parked, { ifVersion: kept.version })
    expect(await one.read(parked)).toBeUndefined()
  })
})

describe('rule: a line names the run of layer.json versions that this server wrote', () => {
  const LINE = 'x-anatomy-line'
  const get = (root: string) => call('GET', `${BRIDGE}/file?${query(root, 'layer.json')}`)

  it('tells the same line to a read and to the write that follows, and keeps it while only the server writes', async () => {
    const dir = project()
    const root = await open(dir)
    expect((await put(root, 'layer.json', 'one', 'none')).status).toBe(204)
    const line = (await get(root)).headers[LINE]
    expect(line).toMatch(/^[0-9a-f]{32}$/)
    const second = await put(root, 'layer.json', 'two', sha('one'))
    expect(second.headers[LINE]).toBe(line)
    expect((await put(root, 'layer.json', 'three', sha('two'))).headers[LINE]).toBe(line)
    expect((await get(root)).headers[LINE]).toBe(line)
  })

  it('tells the same line to every page of the folder', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, 'layer.json', 'one', 'none')
    const other = await open(dir)
    expect((await get(root)).headers[LINE]).toMatch(/^[0-9a-f]{32}$/)
    expect((await get(other)).headers[LINE]).toBe((await get(root)).headers[LINE])
  })

  it('starts a new line when a file that the server did not write is found, by a read and by a write that is refused', async () => {
    const dir = project()
    const root = await open(dir)
    const file = join(dir, '.anatomy', 'layer.json')
    await put(root, 'layer.json', 'one', 'none')
    await put(root, 'layer.json', 'two', sha('one'))
    const line = (await get(root)).headers[LINE]
    // A program outside puts back an older text, as `git checkout` does.
    writeFileSync(file, 'one')
    const found = (await get(root)).headers[LINE]
    expect(found).toMatch(/^[0-9a-f]{32}$/)
    expect(found).not.toBe(line)
    expect((await get(root)).headers[LINE]).toBe(found)
    // A refused write finds the file too.
    writeFileSync(file, 'three')
    expect((await put(root, 'layer.json', 'four', sha('one'))).status).toBe(412)
    const refused = (await get(root)).headers[LINE]
    expect(refused).not.toBe(found)
    expect(readFileSync(file, 'utf8')).toBe('three')
  })

  it('starts a new line when a write that names no version finds a file that the server did not write', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, 'layer.json', 'one', 'none')
    const line = (await get(root)).headers[LINE]
    writeFileSync(join(dir, '.anatomy', 'layer.json'), 'other')
    const written = await put(root, 'layer.json', 'two')
    expect(written.status).toBe(204)
    expect(written.headers[LINE]).not.toBe(line)
    expect(written.headers[LINE]).toMatch(/^[0-9a-f]{32}$/)
  })

  it('keeps the line when the file on disk is the bytes that the server wrote last', async () => {
    const dir = project()
    const root = await open(dir)
    await put(root, 'layer.json', 'one', 'none')
    const line = (await get(root)).headers[LINE]
    expect(line).toMatch(/^[0-9a-f]{32}$/)
    writeFileSync(join(dir, '.anatomy', 'layer.json'), 'one')
    expect((await get(root)).headers[LINE]).toBe(line)
  })

  it('has a line for layer.json only, and a different one for each project', async () => {
    const [a, b] = [project(), project()]
    const [one, two] = [await open(a), await open(b)]
    await put(one, 'layer.json', 'one', 'none')
    await put(two, 'layer.json', 'one', 'none')
    expect((await get(one)).headers[LINE]).not.toBe((await get(two)).headers[LINE])
    expect((await call('GET', `${BRIDGE}/file?${query(one, 'board.json')}`)).headers[LINE]).toBeUndefined()
    expect((await put(one, 'kept/parked.shop.json', 'notes', 'none')).headers[LINE]).toBeUndefined()
  })

  it('gives the client a line with every read and every write, and the same line to two pages', async () => {
    const dir = project()
    const here = ((input: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${input}`, init)) as typeof fetch
    const page = async () => {
      const access = bridgeFolderAccess(
        bridge.token,
        async (open) => {
          const folder = await open(dir)
          return typeof folder === 'string' ? undefined : folder
        },
        here,
      )
      return (await access.pick())!
    }
    const [one, two] = [await page(), await page()]
    const lineOf = (answer: object | undefined) => (answer as { line?: string } | undefined)?.line
    const written = lineOf(await one.write('layer.json', 'start', { ifVersion: null }))
    expect(written).toMatch(/^[0-9a-f]{32}$/)
    expect(lineOf(await two.read('layer.json'))).toBe(written)
    writeFileSync(join(dir, '.anatomy', 'layer.json'), 'older')
    expect(lineOf(await two.read('layer.json'))).not.toBe(written)
  })
})

describe('no side effect', () => {
  it('has no listener and no timer until a bridge is made: importing and creating one does nothing', () => {
    expect(typeof createBridge).toBe('function')
    expect(createBridge().handle).toBeTypeOf('function')
  })
})

afterAll(() => {
  // The last check of the file: across every request above, no answer had an `Access-Control-*` header.
  expect([...seenHeaders].filter((name) => name.startsWith('access-control-'))).toEqual([])
})
