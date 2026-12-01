// The folder bridge: a few endpoints of the local server that read and write the `.anatomy` folder of a project,
// for the page that the same server served and for nothing else. It lets a browser with no folder picker open a project folder.
// Plain Node, no packages, no top-level side effect. `serve.mjs` and the Vite dev and preview servers both use it.
// The rules and the endpoints are in `docs/architecture.md` ("Open folder", "With the bridge"). Every rule has a test in `scripts/bridge.test.ts`.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'

const PREFIX = '/__anatomy/bridge'
const TOKEN_HEADER = 'x-anatomy-bridge'
/** The most bytes of one read or write. The page applies a smaller limit of its own to each file. */
const MAX_BYTES = 16_000_000
const MAX_OPEN_BODY = 65_536
const MAX_PATH_LENGTH = 4096
const MAX_ROOTS = 16
const METHODS = ['GET', 'POST', 'PUT']

/** The only names the bridge reads or writes, written out here and never built from a request. */
const FIXED_NAMES = new Map(
  ['board.json', 'layer.json', 'layer.backup.json', 'feedback.json', 'README.md', 'anatomy.mjs', 'board.schema.json'].map((name) => [name, name]),
)
const GUIDE_TOPIC = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
const MAX_TOPIC_LENGTH = 100
const ROOT_ID = /^[0-9a-f]{32}$/
const LOOPBACK = /^(?:::1|(?:::ffff:)?127(?:\.\d{1,3}){3})$/

class Refusal extends Error {
  /** @param {number} status @param {string} code */
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

const sha256 = (text) => createHash('sha256').update(text).digest()

/**
 * The file a name stands for, as a folder inside `.anatomy` and the name of the file in it.
 * The result holds only text from the lists above or text that matched the topic pattern.
 * @returns {{ folder: '' | 'guide', base: string } | undefined}
 */
function parseName(name) {
  const fixed = FIXED_NAMES.get(name)
  if (fixed !== undefined) return { folder: '', base: fixed }
  if (name.startsWith('guide/')) {
    const topic = name.slice('guide/'.length)
    if (topic.length <= MAX_TOPIC_LENGTH && GUIDE_TOPIC.test(topic)) return { folder: 'guide', base: topic }
  }
  return undefined
}

/**
 * A plain file with one name. A hard link is another name of a file that may live outside the project,
 * so a file with more than one name is refused like a symbolic link.
 */
const isPlainFile = (info) => !info.isSymbolicLink() && info.isFile() && info.nlink === 1

const lstatOrUndefined = (path) =>
  lstat(path).catch((error) => {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return undefined
    throw error
  })

/**
 * Checks the way to a file of `.anatomy` with `lstat`, so that no link on the way can lead out of the project.
 * With `create`, the missing folders are made. Without it, a missing folder or file is reported as missing.
 * @returns {Promise<{ dir: string, file: string } | undefined>} `undefined` when the folder is missing.
 */
async function reach(rootPath, { folder, base }, create) {
  // The folder of the project may be gone since it was opened.
  const realRoot = await realpath(rootPath).catch((error) => {
    throw error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? new Refusal(404, 'missing') : error
  })
  const prefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep
  let dir = realRoot
  for (const part of folder === '' ? ['.anatomy'] : ['.anatomy', folder]) {
    dir = join(dir, part)
    let info = await lstatOrUndefined(dir)
    if (!info && create) {
      await mkdir(dir).catch((error) => {
        if (error?.code !== 'EEXIST') throw error
      })
      info = await lstatOrUndefined(dir)
    }
    if (!info) return undefined
    // A link is refused, and so is anything that is not a plain folder.
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Refusal(403, 'forbidden')
  }
  const realDir = await realpath(dir)
  if (!(realDir + sep).startsWith(prefix)) throw new Refusal(403, 'forbidden')
  const file = join(dir, base)
  const info = await lstatOrUndefined(file)
  if (info && !isPlainFile(info)) throw new Refusal(403, 'forbidden')
  return { dir, file }
}

/** Reads the request body, or refuses it as soon as it is over `limit`. The rest of an oversized body is dropped by the server. */
function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > limit) {
      reject(new Refusal(413, 'too-large'))
      return
    }
    const chunks = []
    let size = 0
    let over = false
    req.on('data', (chunk) => {
      size += chunk.length
      if (over) return
      if (size > limit) {
        over = true
        chunks.length = 0
        reject(new Refusal(413, 'too-large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!over) resolveBody(Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

/** Writes a file whole or not at all: a temporary file in the same folder, then a rename. */
async function writeWhole(dir, base, bytes) {
  const temporary = join(dir, `${base}.${randomBytes(8).toString('hex')}.tmp`)
  try {
    const handle = await open(temporary, 'wx')
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, join(dir, base))
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

function send(res, status, headers = {}, body) {
  res.writeHead(status, {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'cross-origin-resource-policy': 'same-origin',
    ...headers,
  })
  res.end(body)
}

const sendJson = (res, status, value) => send(res, status, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify(value))
const sendError = (res, refusal) => sendJson(res, refusal.status, { error: refusal.code })

/** The two names of this server, with the port its socket listens on. */
const ownHosts = (req) => [`127.0.0.1:${req.socket.localPort}`, `localhost:${req.socket.localPort}`]

/**
 * Whether a request names this server in `Host`. Any other name is a page that rebound its own host name to 127.0.0.1 (DNS rebinding).
 * The bridge checks it on every request, and the release server on every file, so that a rebound page cannot read the token in the page.
 */
export const isOwnHost = (req) => typeof req.headers.host === 'string' && ownHosts(req).includes(req.headers.host)

export function createBridge() {
  const token = randomBytes(32).toString('hex')
  const tokenDigest = sha256(token)
  /** Root id to the real path of a project folder. A Map keeps the order of insertion, so the first key is the oldest. */
  const roots = new Map()

  /**
   * The checks that every request passes before anything else: where it comes from, and the token.
   * Returns the reason for a refusal, or undefined. The token is checked last, so `bad-token` is said only to a request that
   * is otherwise the page of this server: a page that was served before the server restarted.
   */
  function gate(req) {
    if (typeof req.socket.remoteAddress !== 'string' || !LOOPBACK.test(req.socket.remoteAddress)) return 'forbidden'
    if (!isOwnHost(req)) return 'forbidden'
    const origin = req.headers.origin
    if (origin !== undefined && !ownHosts(req).some((host) => origin === `http://${host}`)) return 'forbidden'
    const site = req.headers['sec-fetch-site']
    if (site !== undefined && site !== 'same-origin') return 'forbidden'
    const sent = req.headers[TOKEN_HEADER]
    return typeof sent === 'string' && timingSafeEqual(sha256(sent), tokenDigest) ? undefined : 'bad-token'
  }

  function rootPath(query) {
    const ids = query.getAll('root')
    const path = ids.length === 1 && ROOT_ID.test(ids[0]) ? roots.get(ids[0]) : undefined
    if (path === undefined) throw new Refusal(404, 'no-root')
    return path
  }

  function nameOf(query) {
    const names = query.getAll('name')
    const parsed = names.length === 1 ? parseName(names[0]) : undefined
    if (parsed === undefined) throw new Refusal(400, 'bad-name')
    return { parsed, name: names[0] }
  }

  async function open_(req, res) {
    const body = await readBody(req, MAX_OPEN_BODY)
    let typed
    try {
      typed = JSON.parse(body.toString('utf8'))?.path
    } catch {
      throw new Refusal(400, 'bad-request')
    }
    if (typeof typed !== 'string' || typed.length > MAX_PATH_LENGTH || typed.includes('\0')) throw new Refusal(400, 'bad-request')
    let path = typed.trim()
    if (path === '~' || path.startsWith('~/') || path.startsWith(`~${sep}`)) path = homedir() + path.slice(1)
    if (!isAbsolute(path)) throw new Refusal(400, 'not-absolute')
    let real
    try {
      real = await realpath(path)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR' || error?.code === 'EACCES') throw new Refusal(404, 'missing')
      throw error
    }
    if (!(await lstat(real)).isDirectory()) throw new Refusal(400, 'not-a-folder')
    // The same folder keeps its id and becomes the newest. A new folder past the limit drops the oldest.
    let id = randomBytes(16).toString('hex')
    for (const [known, knownPath] of roots) {
      if (knownPath !== real) continue
      id = known
      roots.delete(known)
    }
    roots.set(id, real)
    while (roots.size > MAX_ROOTS) roots.delete(roots.keys().next().value)
    sendJson(res, 200, { root: id, name: basename(resolve(path)) || real })
  }

  async function stat_(res, query) {
    const { parsed } = nameOf(query)
    const root = rootPath(query)
    const reached = await reach(root, parsed, false)
    const info = reached && (await lstatOrUndefined(reached.file))
    if (!info) throw new Refusal(404, 'missing')
    sendJson(res, 200, { lastModified: Math.floor(info.mtimeMs), size: info.size })
  }

  async function read(res, query) {
    const { parsed } = nameOf(query)
    const root = rootPath(query)
    const reached = await reach(root, parsed, false)
    if (!reached) throw new Refusal(404, 'missing')
    let handle
    try {
      // The file is opened without following a link, so a link made after the check above is still refused.
      // It is opened without waiting, so a pipe swapped in after the check cannot hold the server.
      handle = await open(reached.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Refusal(404, 'missing')
      if (error?.code === 'ELOOP') throw new Refusal(403, 'forbidden')
      throw error
    }
    try {
      // The checks again, on the file that is open, so a file swapped in after the check above is still refused.
      const info = await handle.stat()
      if (!isPlainFile(info)) throw new Refusal(403, 'forbidden')
      // The size is checked before any byte is read.
      if (info.size > MAX_BYTES) throw new Refusal(413, 'too-large')
      const bytes = Buffer.alloc(info.size)
      let filled = 0
      while (filled < bytes.length) {
        const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled)
        if (bytesRead === 0) break
        filled += bytesRead
      }
      send(
        res,
        200,
        { 'content-type': 'text/plain; charset=utf-8', 'x-anatomy-modified': String(Math.floor(info.mtimeMs)), 'content-length': String(filled) },
        bytes.subarray(0, filled),
      )
    } finally {
      await handle.close()
    }
  }

  async function write(req, res, query) {
    const { parsed, name } = nameOf(query)
    // The agent writes the board. The app only reads it.
    if (name === 'board.json') throw new Refusal(403, 'read-only')
    const root = rootPath(query)
    // Refuse a link before any byte is read, and again after the folders are made.
    await reach(root, parsed, false)
    const bytes = await readBody(req, MAX_BYTES)
    const reached = await reach(root, parsed, true)
    if (!reached) throw new Refusal(403, 'forbidden')
    await writeWhole(reached.dir, parsed.base, bytes)
    send(res, 204)
  }

  async function answer(req, res) {
    if (!METHODS.includes(req.method ?? '')) {
      send(res, 405, { allow: METHODS.join(', ') })
      return
    }
    const refused = gate(req)
    if (refused) throw new Refusal(403, refused)
    let url
    try {
      url = new URL(req.url ?? '', 'http://bridge.invalid')
    } catch {
      throw new Refusal(400, 'bad-request')
    }
    const route = `${req.method} ${url.pathname}`
    switch (route) {
      case `GET ${PREFIX}`:
        send(res, 204)
        return
      case `POST ${PREFIX}/open`:
        return await open_(req, res)
      case `GET ${PREFIX}/stat`:
        return await stat_(res, url.searchParams)
      case `GET ${PREFIX}/file`:
        return await read(res, url.searchParams)
      case `PUT ${PREFIX}/file`:
        return await write(req, res, url.searchParams)
    }
    if ([PREFIX, `${PREFIX}/open`, `${PREFIX}/stat`, `${PREFIX}/file`].includes(url.pathname)) {
      send(res, 405, { allow: METHODS.join(', ') })
      return
    }
    throw new Refusal(404, 'not-found')
  }

  return {
    token,
    /** The page with the token in a meta tag, and a policy that lets it call the server it came from. */
    page(html) {
      const policy = /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/i.exec(html)
      let out = html
      if (policy) {
        // The build writes the quotes of the policy as `&#39;` in the attribute. A policy written by hand may use plain quotes.
        const none = /connect-src (?:'|&#39;|&apos;)none(?:'|&#39;|&apos;)/
        const found = none.exec(policy[0])
        if (!found) throw new Error("The policy of the page has no connect-src 'none' for the bridge to open.")
        out = out.replace(policy[0], policy[0].replace(found[0], found[0].replace('none', 'self')))
      }
      out = out.replace(/<meta\b[^>]*\bname\s*=\s*["']?anatomy-bridge["']?[^>]*>\s*/gi, '')
      const head = /<head(?:\s[^>]*)?>/i.exec(out)
      if (!head) throw new Error('The page has no head element for the bridge token.')
      const at = head.index + head[0].length
      return `${out.slice(0, at)}<meta name="anatomy-bridge" content="${token}">${out.slice(at)}`
    },
    /** Answers a request whose URL starts with the bridge path, and resolves `true`. Resolves `false` for any other request. */
    async handle(req, res) {
      if (!(req.url ?? '').startsWith(PREFIX)) return false
      try {
        await answer(req, res)
      } catch (error) {
        if (res.headersSent) {
          res.destroy()
        } else if (error instanceof Refusal) {
          sendError(res, error)
        } else {
          sendError(res, new Refusal(500, 'io'))
        }
      }
      return true
    },
  }
}
