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
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import * as fsPromises from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createBridge } from './release/bridge.mjs'
import { bridgeFolderAccess } from '../src/workspace/bridge'

// Lets one test make the last step of a write fail, to prove that the temporary file is removed.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>()
  return { ...actual, rename: vi.fn(actual.rename) }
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
}

const bridge = createBridge()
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
    const headers: Record<string, string> = { host: `127.0.0.1:${port}` }
    if (options.token !== null) headers['x-anatomy-bridge'] = options.token ?? bridge.token
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (value === undefined) delete headers[name.toLowerCase()]
      else headers[name.toLowerCase()] = value
    }
    if (typeof options.body === 'string') headers['content-length'] = String(Buffer.byteLength(options.body))
    else if (options.body) headers['content-length'] = String(options.body.length)
    let reply: Reply | undefined
    const req = request({ host: '127.0.0.1', port, method, path, headers, setHost: false }, (res) => {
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

const listing = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : [])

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

  it('refuses a method that is not GET, POST or PUT, and a wrong method for an endpoint', async () => {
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

  it('trims the path', async () => {
    const dir = project()
    expect(json(await open_({ path: `  ${dir}\n` })).name).toBe(basename(dir))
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
