// The folder bridge: a few endpoints of the local server that read and write the `.anatomy` folder of a project,
// for the page that the same server served and for nothing else. It is how the page reads a project folder.
// Plain Node, no packages, no top-level side effect. `serve.mjs` and the Vite dev and preview servers both use it.
// Every rule has a test in `scripts/bridge.test.ts`.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, mkdir, open, readdir, realpath, rename, rm, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

const PREFIX = '/__anatomy/bridge'
const TOKEN_HEADER = 'x-anatomy-bridge'
const VERSION_HEADER = 'x-anatomy-version'
const IF_VERSION_HEADER = 'x-anatomy-if-version'
const LINE_HEADER = 'x-anatomy-line'
/** The most bytes of one read or write. The page applies a smaller limit of its own to each file. */
const MAX_BYTES = 16_000_000
const MAX_OPEN_BODY = 65_536
const MAX_TICKET_BODY = 1024
const MAX_PATH_LENGTH = 4096
/** How often a file that is replaced during the read is opened. */
const READ_TRIES = 5
/** How long a request waits for its turn at a file. */
const TURN_WAIT_MS = 10_000
const MAX_ROOTS = 16
const METHODS = ['GET', 'POST', 'PUT', 'DELETE']
const ENDPOINTS = [PREFIX, ...['open', 'stat', 'file', 'ticket', 'copies', 'copy'].map((name) => `${PREFIX}/${name}`)]

/** The only names the bridge reads or writes, written out here and never built from a request. */
const FIXED_NAMES = new Map(
  ['board.json', 'layer.json', 'layer.backup.json', 'feedback.json', 'README.md', 'anatomy.mjs', 'board.schema.json'].map((name) => [name, name]),
)
const GUIDE_TOPIC = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
const MAX_TOPIC_LENGTH = 100
/** The form of a board ID in the board schema. */
const BOARD_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_BOARD_ID_LENGTH = 64
/** A layer of a board that is not the one on disk now. The name holds the ID of the board. */
const PARKED = /^parked\.(.+)\.json$/s
/** A layer file that could not be used or merged. The name holds the start of its version. */
const COPY = /^copy\.([0-9a-f]{16})\.json$/
export const MAX_COPIES = 200
/** The most bytes of a copy whose work is read when the kept folder is full. A larger copy stays, because it may hold anything. */
export const MAX_READ_BYTES = 8_000_000
/** Every field of a layer of this format and of version 2. A copy with any other field stays, since its value is not read. */
export const LAYER_KEYS = [
  'format',
  'schemaVersion',
  'boardId',
  'positions',
  'sizes',
  'placed',
  'notes',
  'links',
  'marks',
  'arrows',
  'groupNotes',
  'proposals',
  'reconnects',
  'archive',
  'answers',
  'kept',
  'sent',
  'reviewed',
  'laidOut',
]
/** A copy of version 2 is read too, or the copies an earlier version of Anatomy made would fill the folder for good. */
const READ_VERSIONS = [2, 3]
const LAYER_LISTS = ['notes', 'links', 'marks', 'proposals', 'reconnects', 'archive', 'answers', 'kept']
const LAYER_MAPS = ['positions', 'sizes', 'placed', 'arrows', 'groupNotes']
const LAYER_SINGLE = ['sent', 'reviewed', 'laidOut']
/** The file that makes the kept folder ignore itself. No request can name it. */
const KEPT_IGNORE = { base: '.gitignore', text: '*\n' }
const VERSION = /^[0-9a-f]{64}$/
const TICKET = /^[0-9a-f]{32}$/
const ROOT_ID = /^[0-9a-f]{32}$/
const COPY_ID = /^[0-9a-f]{32}$/
const LOOPBACK = /^(?:::1|(?:::ffff:)?127(?:\.\d{1,3}){3})$/

class Refusal extends Error {
  /** @param {number} status @param {string} code */
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

/** The file on disk is not the version that the request names. `actual` is the version it has, or null when there is no file. */
class Changed extends Refusal {
  /** @param {string | null} actual */
  constructor(actual) {
    super(412, 'changed')
    this.actual = actual
  }
}

const sha256 = (text) => createHash('sha256').update(text).digest()

/** The version of a file: the SHA-256 of its bytes, as 64 lowercase hex characters. */
const versionOf = (bytes) => sha256(bytes).toString('hex')
const EMPTY_VERSION = versionOf('')

/**
 * The name of a project folder, made of its real path alone: an inode changes with each mount on some volumes. A folder that
 * replaces another one under the same path has the same name, and the version check of each write looks after its files.
 */
export const folderKey = (realRoot) => sha256(realRoot).toString('hex')

/** Whether a value is a board ID, which may become part of a path. */
const isBoardId = (value) => typeof value === 'string' && value.length <= MAX_BOARD_ID_LENGTH && BOARD_ID.test(value)

/**
 * The file a name stands for, as a folder inside `.anatomy` and the name of the file in it.
 * The result holds only text from the lists above or text that matched the topic pattern.
 * @returns {{ folder: '' | 'guide' | 'kept', base: string, kind?: 'parked' | 'copy' } | undefined}
 */
function parseName(name) {
  const fixed = FIXED_NAMES.get(name)
  if (fixed !== undefined) return { folder: '', base: fixed }
  if (name.startsWith('guide/')) {
    const topic = name.slice('guide/'.length)
    if (topic.length <= MAX_TOPIC_LENGTH && GUIDE_TOPIC.test(topic)) return { folder: 'guide', base: topic }
  }
  if (name.startsWith('kept/')) {
    const base = name.slice('kept/'.length)
    if (isBoardId(PARKED.exec(base)?.[1])) return { folder: 'kept', base, kind: 'parked' }
    if (COPY.test(base)) return { folder: 'kept', base, kind: 'copy' }
  }
  return undefined
}

/** `layer.json`, the one file that has a line. */
const isLayer = (parsed) => parsed.folder === '' && parsed.base === 'layer.json'

/**
 * A plain file with one name. A hard link is another name of a file that may live outside the project,
 * so a file with more than one name is refused like a symbolic link. A file that was replaced a moment ago has no name left.
 */
const isPlainFile = (info) => !info.isSymbolicLink() && info.isFile() && info.nlink <= 1

const lstatOrUndefined = (path, options) =>
  lstat(path, options).catch((error) => {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return undefined
    throw error
  })

/** The real path of a project. Its folder may be gone since it was opened. */
const realRootOf = (rootPath) =>
  realpath(rootPath).catch((error) => {
    throw error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? new Refusal(404, 'missing') : error
  })

/**
 * Checks the way to a file of `.anatomy` with `lstat`, so that no link on the way can lead out of the project.
 * With `create`, the missing folders are made. Without it, a missing folder or file is reported as missing.
 * @returns {Promise<{ realRoot: string, dir: string, file: string } | undefined>} `undefined` when the folder is missing.
 */
async function reach(rootPath, { folder, base }, create) {
  const realRoot = await realRootOf(rootPath)
  const prefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep
  let dir = realRoot
  for (const part of folder === '' ? ['.anatomy'] : ['.anatomy', folder]) {
    dir = join(dir, part)
    let info = await lstatOrUndefined(dir)
    if (!info && create) {
      await mkdir(dir).catch((error) => {
        if (error?.code !== 'EEXIST') throw error
      })
      await syncFolder(dirname(dir))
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
  return { realRoot, dir, file }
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

/**
 * The bytes of a plain file and its modification time, or undefined when it is missing. A file that is replaced during the read
 * is read again, so the bytes are never those of a file that has no name any more.
 */
async function readWhole(file) {
  for (let tries = 0; tries < READ_TRIES; tries++) {
    const found = await readOnce(file)
    if (found !== 'replaced') return found
  }
  throw new Error('The file is replaced again and again.')
}

/** One try of `readWhole`. The size is checked before any byte is read. */
async function readOnce(file) {
  let handle
  try {
    // The file is opened without following a link, so a link made after the check of `reach` is still refused.
    // It is opened without waiting, so a pipe swapped in after the check cannot hold the server.
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    if (error?.code === 'ELOOP') throw new Refusal(403, 'forbidden')
    throw error
  }
  try {
    // The checks again, on the file that is open, so a file swapped in after the check above is still refused.
    const info = await handle.stat()
    if (!isPlainFile(info)) throw new Refusal(403, 'forbidden')
    if (info.size > MAX_BYTES) throw new Refusal(413, 'too-large')
    const bytes = Buffer.alloc(info.size)
    let filled = 0
    while (filled < bytes.length) {
      const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled)
      if (bytesRead === 0) break
      filled += bytesRead
    }
    if ((await handle.stat()).nlink === 0) return 'replaced'
    return { bytes: bytes.subarray(0, filled), mtimeMs: info.mtimeMs }
  } finally {
    await handle.close()
  }
}

/** The version of the file on disk, or null when it is missing. */
async function versionAt(file) {
  const found = await readWhole(file)
  return found ? versionOf(found.bytes) : null
}

/** Asks the disk to keep a new, replaced or removed name. Not every platform can do it, and a write that is done stays done. */
async function syncFolder(dir) {
  try {
    const handle = await open(dir, constants.O_RDONLY)
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch {
    // Windows cannot open a folder, and some file systems refuse the sync.
  }
}

/**
 * The line of each `layer.json`: a random name that stays while every version of the file is one that this server wrote. A page
 * that finds the file with the line it knows, in any browser, knows that a window wrote what it found, and not a program outside
 * (a checkout of git, a sync service) that put another text there. Only the id and the last version are kept, in memory. The
 * oldest folders go first, and a folder that lost its line gets a new one, which only makes a page doubt.
 */
const lines = new Map()
const MAX_LINES = 64

/** The line that `layer.json` is on when it is found as this version (null: not there). Another version than the last one written starts a new line. */
function observeLine(key, found) {
  let line = lines.get(key)
  if (line?.version !== found) line = { id: randomBytes(16).toString('hex'), version: found }
  lines.delete(key)
  lines.set(key, line)
  if (lines.size > MAX_LINES) lines.delete(lines.keys().next().value)
  return line
}

/** The last turn of each queue that has one. One map for all bridges of the process. */
const turns = new Map()

/**
 * Runs `work` after everything that came before it under the same key, whether that worked or failed. The wait is bounded, so a
 * file operation that hangs fails the requests behind it. A request that gave up never runs, and one that has started is never cut off.
 */
function inTurn(key, work) {
  return new Promise((resolveTurn, reject) => {
    let waiting = work
    const timer = setTimeout(() => {
      // Nothing is kept of it, so the requests behind a hanging one hold no text.
      waiting = undefined
      reject(new Error('The file is busy.'))
    }, TURN_WAIT_MS)
    const turn = (turns.get(key) ?? Promise.resolve()).then(() => {
      clearTimeout(timer)
      return waiting?.()
    })
    turn.then(resolveTurn, reject)
    const settled = turn.then(
      () => undefined,
      () => undefined,
    )
    turns.set(key, settled)
    void settled.then(() => {
      if (turns.get(key) === settled) turns.delete(key)
    })
  })
}

/**
 * The queue of a file: the identity of the project folder and the name. A folder can have two real paths (a firmlink of macOS, a
 * mount), so its path is not enough. The kept folder has one queue for all its files, because the limit on copies counts them.
 */
async function queueOf(rootPath, { folder, base }) {
  const info = await lstatOrUndefined(await realRootOf(rootPath), { bigint: true })
  if (!info) throw new Refusal(404, 'missing')
  return `${info.dev}:${info.ino}/${folder === 'kept' ? folder : `${folder}/${base}`}`
}

/**
 * Writes a file whole or not at all: a temporary file in the same folder, then a rename. `beforeRename` runs last, and nothing is
 * replaced when it throws.
 */
async function writeWhole(dir, base, bytes, beforeRename) {
  const temporary = join(dir, `${base}.${randomBytes(8).toString('hex')}.tmp`)
  try {
    const handle = await open(temporary, 'wx')
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await beforeRename?.()
    await rename(temporary, join(dir, base))
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
  await syncFolder(dir)
}

/** One field of a value from a file. Never an inherited one. */
const own = (value, field) => (typeof value === 'object' && value !== null && Object.hasOwn(value, field) ? value[field] : undefined)
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A value as text, with the keys of each object in order, so the same value is the same text in any order or spacing. */
const canonical = (value) => JSON.stringify(value, (_, v) => (isRecord(v) ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1))) : v))

/**
 * Each value of the user's work in the text of a layer, with its board and its field: each entry of a list, each card of a field of
 * cards, and each field of one value. Undefined when the text is not a layer of this format, of one board, with only the fields that
 * this version knows. A copy is data from the disk: its values are compared as text, and nothing in it is run.
 * @param {string} text
 * @returns {Set<string> | undefined}
 */
export function workIn(text) {
  let layer
  try {
    layer = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isRecord(layer) || own(layer, 'format') !== 'anatomy-layer' || !READ_VERSIONS.includes(own(layer, 'schemaVersion'))) return undefined
  const boardId = own(layer, 'boardId')
  if (typeof boardId !== 'string' || !Object.keys(layer).every((key) => LAYER_KEYS.includes(key))) return undefined
  const board = JSON.stringify(boardId)
  const work = new Set()
  for (const name of LAYER_LISTS) {
    const list = Object.hasOwn(layer, name) ? layer[name] : []
    if (!Array.isArray(list)) return undefined
    for (const entry of list) work.add(`${board} ${name} ${canonical(entry)}`)
  }
  for (const name of LAYER_MAPS) {
    const cards = Object.hasOwn(layer, name) ? layer[name] : {}
    if (!isRecord(cards)) return undefined
    for (const [id, value] of Object.entries(cards)) work.add(`${board} ${name} ${JSON.stringify(id)} ${canonical(value)}`)
  }
  for (const name of LAYER_SINGLE) if (Object.hasOwn(layer, name)) work.add(`${board} ${name} ${canonical(layer[name])}`)
  return work
}

/**
 * The copies that go so that one more fits under the limit: the oldest first, never the newest copy, never the newest copy of a
 * part of the work, and never a copy that cannot be read. Undefined when too few can go: then none goes.
 * @param {{ base: string, time: number, work: Set<string> | undefined }[]} copies
 */
export function copiesToRemove(copies) {
  const over = copies.length - (MAX_COPIES - 1)
  if (over <= 0) return []
  const newestFirst = copies.toSorted((a, b) => b.time - a.time || (a.base < b.base ? 1 : a.base > b.base ? -1 : 0))
  const held = new Set()
  const free = []
  for (const [at, { base, work }] of newestFirst.entries()) {
    if (!work) continue
    const newest = [...work].some((part) => !held.has(part))
    for (const part of work) held.add(part)
    if (at > 0 && !newest) free.push(base)
  }
  return free.length < over ? undefined : free.slice(-over)
}

/**
 * A copy in the kept folder as the rule of room sees it, with its time to the millisecond. Undefined when it
 * is gone or is a folder. A file that is not plain, too large, not a layer, or that cannot be read may hold anything.
 */
async function lookAtCopy(dir, base) {
  let info
  try {
    info = await lstatOrUndefined(join(dir, base))
  } catch {
    // It is there and may hold anything. With no time of its own it is the oldest, as in the browser.
    return { base, time: -Infinity, work: undefined }
  }
  if (!info || info.isDirectory()) return undefined
  const time = Math.floor(info.mtimeMs)
  if (!isPlainFile(info) || info.size > MAX_READ_BYTES) return { base, time, work: undefined }
  const found = await readWhole(join(dir, base)).catch(() => undefined)
  return { base, time, work: found && workIn(found.bytes.toString('utf8')) }
}

/**
 * Makes room in a full kept folder for one more copy: the copies that `copiesToRemove` lets go are removed. Refuses when it cannot.
 * It runs in the queue of the kept folder, so no other write of the folder runs at the same time.
 */
async function makeCopyRoom(dir, base) {
  const others = (await readdir(dir)).filter((name) => COPY.test(name) && name !== base)
  if (others.length < MAX_COPIES) return
  const copies = (await Promise.all(others.map((name) => lookAtCopy(dir, name)))).filter(Boolean)
  const go = copiesToRemove(copies)
  if (!go) throw new Refusal(409, 'too-many-copies')
  let left = copies.length
  for (const name of go) {
    const file = join(dir, name)
    const info = await lstatOrUndefined(file)
    if (info && !isPlainFile(info)) continue
    const gone = await unlink(file).then(
      () => true,
      (error) => error?.code === 'ENOENT',
    )
    if (gone) left--
  }
  if (left >= MAX_COPIES) throw new Refusal(409, 'too-many-copies')
}

/** Makes the kept folder ready for one more file: there is room for it, and the folder ignores itself before it holds anything. */
async function prepareKept(dir, { base, kind }) {
  if (kind === 'copy') await makeCopyRoom(dir, base)
  const info = await lstatOrUndefined(join(dir, KEPT_IGNORE.base))
  if (info && !isPlainFile(info)) throw new Refusal(403, 'forbidden')
  // A crash can leave the file empty. Any other text is the user's.
  if (!info || info.size === 0) await writeWhole(dir, KEPT_IGNORE.base, KEPT_IGNORE.text)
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
const sendError = (res, refusal) =>
  sendJson(res, refusal.status, refusal instanceof Changed ? { error: refusal.code, version: refusal.actual ?? 'none' } : { error: refusal.code })

/** The two names of this server, with the port its socket listens on. */
const ownHosts = (req) => [`127.0.0.1:${req.socket.localPort}`, `localhost:${req.socket.localPort}`]

/**
 * Whether a request names this server in `Host`. Any other name is a page that rebound its own host name to 127.0.0.1 (DNS rebinding).
 * The bridge checks it on every request, and the release server on every file, so that a rebound page cannot read the token in the page.
 */
export const isOwnHost = (req) => typeof req.headers.host === 'string' && ownHosts(req).includes(req.headers.host)

/**
 * The version that a request replaces: null for `none`, undefined when it names none. Any other text is refused, so a version
 * that got damaged never turns into a write without a check.
 */
function ifVersionOf(req) {
  const sent = req.headers[IF_VERSION_HEADER]
  if (sent === undefined) return undefined
  if (sent === 'none') return null
  if (typeof sent !== 'string' || !VERSION.test(sent)) throw new Refusal(400, 'bad-request')
  return sent
}

/** The ID that a board file gives itself, or undefined. The file is data: only its own field `id` is read. */
function idInBoard(bytes) {
  try {
    const board = JSON.parse(bytes.toString('utf8'))
    return typeof board === 'object' && board !== null && Object.hasOwn(board, 'id') ? board.id : undefined
  } catch {
    return undefined
  }
}

/** The value of one field of a JSON body, whatever it is. */
async function fieldOf(req, limit, field) {
  const body = await readBody(req, limit)
  try {
    return JSON.parse(body.toString('utf8'))?.[field]
  } catch {
    throw new Refusal(400, 'bad-request')
  }
}

/**
 * `tickets` turns a single-use launch ticket into the path of a folder. Without it, no ticket is known.
 * `copies` keeps the safety copies of the layers that are written. Without it, there are none.
 */
export function createBridge({ tickets, copies } = {}) {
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
    const typed = await fieldOf(req, MAX_OPEN_BODY, 'path')
    if (typeof typed !== 'string' || typed.length > MAX_PATH_LENGTH || typed.includes('\0')) throw new Refusal(400, 'bad-request')
    // The path is taken as it is. A folder whose name ends with a space is not the folder without it.
    let path = typed
    if (path === '~' || path.startsWith('~/') || path.startsWith(`~${sep}`)) path = homedir() + path.slice(1)
    if (!isAbsolute(path)) throw new Refusal(400, 'not-absolute')
    let real
    try {
      real = await realpath(path)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') throw new Refusal(404, 'missing')
      // A folder that is there but may not be searched is not a folder that is missing.
      if (error?.code === 'EACCES' || error?.code === 'EPERM') throw new Refusal(403, 'denied')
      throw error
    }
    if (!(await lstat(real)).isDirectory()) throw new Refusal(400, 'not-a-folder')
    // A folder that exists but may not be read or searched is not a folder that fails later with an error of the disk.
    try {
      await access(real, constants.R_OK | constants.X_OK)
    } catch (error) {
      if (error?.code === 'EACCES' || error?.code === 'EPERM') throw new Refusal(403, 'denied')
      throw error
    }
    // The same folder keeps its id and becomes the newest. A new folder past the limit drops the oldest.
    let id = randomBytes(16).toString('hex')
    for (const [known, knownPath] of roots) {
      if (knownPath !== real) continue
      id = known
      roots.delete(known)
    }
    roots.set(id, real)
    while (roots.size > MAX_ROOTS) roots.delete(roots.keys().next().value)
    // The page sees by the folder, after a restart, that a link names another one.
    // The path is told with its separators and its `~` written out, so two spellings of one folder are one path to the page.
    // A `..` after a link leads to the folder above the target of the link, not to the one above the link, so only the real path names it.
    const named = path.split(/[\\/]+/).includes('..') ? real : resolve(path)
    sendJson(res, 200, { root: id, name: basename(named) || real, folder: folderKey(real), path: named })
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
    const found = await readWhole(reached.file)
    if (!found) throw new Refusal(404, 'missing')
    const { bytes, mtimeMs } = found
    const version = versionOf(bytes)
    // A line is told for `layer.json` only.
    const line = isLayer(parsed) ? observeLine(await queueOf(root, parsed), version) : undefined
    send(
      res,
      200,
      {
        'content-type': 'text/plain; charset=utf-8',
        'x-anatomy-modified': String(Math.floor(mtimeMs)),
        [VERSION_HEADER]: version,
        ...(line ? { [LINE_HEADER]: line.id } : {}),
        'content-length': String(bytes.length),
      },
      bytes,
    )
  }

  async function write(req, res, query) {
    const { parsed, name } = nameOf(query)
    // The agent writes the board. The app only reads it.
    if (name === 'board.json') throw new Refusal(403, 'read-only')
    const root = rootPath(query)
    const ifVersion = ifVersionOf(req)
    // A parked layer holds the only notes of its board, so it is never replaced unseen.
    if (parsed.kind === 'parked' && ifVersion === undefined) throw new Refusal(400, 'bad-request')
    // Refuse a link before any byte is read, and again after the folders are made.
    await reach(root, parsed, false)
    const bytes = await readBody(req, MAX_BYTES)
    const version = versionOf(bytes)
    if (parsed.kind === 'copy' && COPY.exec(parsed.base)?.[1] !== version.slice(0, 16)) throw new Refusal(400, 'bad-name')
    let copied = Promise.resolve()
    const queue = await queueOf(root, parsed)
    /** Where `writeInTurn` puts the line of the layer that it wrote. */
    const told = isLayer(parsed) ? { key: queue, id: undefined, replaced: undefined } : undefined
    await inTurn(queue, async () => {
      const realRoot = await writeInTurn(root, parsed, bytes, version, ifVersion, told)
      // Called in the turn, so the copies come in the order of the writes. Nothing waits for one before the answer.
      if (name === 'layer.json' || parsed.kind === 'parked') copied = keepCopy(realRoot, bytes, told?.replaced)
    })
    send(res, 204, { [VERSION_HEADER]: version, ...(told?.id ? { [LINE_HEADER]: told.id } : {}) })
    // The request is done when its copy is, so a server that stops waits for it like for a save.
    await copied
  }

  /** A copy that fails never fails the save. */
  async function keepCopy(realRoot, bytes, replaced) {
    try {
      await copies?.keep(realRoot, bytes, replaced)
    } catch {
      // The store logs it.
    }
  }

  /** The check and the write of one `PUT`. The caller holds the turn of the file. Gives the real path of the project it wrote in. */
  async function writeInTurn(root, parsed, bytes, version, ifVersion, told) {
    const isCopy = parsed.kind === 'copy'
    // The folders are not made yet, so a refused write leaves nothing behind.
    const before = isCopy || ifVersion !== undefined || told ? await reach(root, parsed, false) : undefined
    const found = before ? await versionAt(before.file) : null
    // A write that names no version finds the file too, so a text that another program put there is never taken for the server's.
    const line = told && observeLine(told.key, found)
    // What the write replaces, for the copy of the server: it checks whether that is the last one that it kept.
    if (told) told.replaced = found
    if (isCopy) {
      // A copy is written once. One that is there already is done, and an empty one is left of a crash.
      if (found === version) return undefined
      if (found !== null && found !== EMPTY_VERSION) throw new Refusal(409, 'other-copy')
    } else if (ifVersion !== undefined && found !== ifVersion) {
      throw new Changed(found)
    }
    const reached = await reach(root, parsed, true)
    if (!reached) throw new Refusal(403, 'forbidden')
    if (parsed.folder === 'kept') await prepareKept(reached.dir, parsed)
    await writeWhole(reached.dir, parsed.base, bytes, async () => {
      if (!isCopy && ifVersion === undefined) return
      // Another program takes no part in the queue, so the file is compared again just before it is replaced.
      const now = await versionAt(reached.file)
      if (now !== found) throw isCopy ? new Refusal(409, 'other-copy') : new Changed(now)
    })
    if (line) {
      // The file is this server's now. It is the newest of the line, whatever a read saw meanwhile.
      line.version = version
      lines.delete(told.key)
      lines.set(told.key, line)
      told.id = line.id
    }
    return reached.realRoot
  }

  async function remove(req, res, query) {
    const { parsed } = nameOf(query)
    // A parked layer is the only file that Anatomy removes.
    if (parsed.kind !== 'parked') throw new Refusal(400, 'bad-name')
    const root = rootPath(query)
    const ifVersion = ifVersionOf(req)
    if (typeof ifVersion !== 'string') throw new Refusal(400, 'bad-request')
    await inTurn(await queueOf(root, parsed), async () => {
      const reached = await reach(root, parsed, false)
      const found = reached ? await versionAt(reached.file) : null
      if (!reached || found === null) return
      if (found !== ifVersion) throw new Changed(found)
      await unlink(reached.file).catch((error) => {
        if (error?.code !== 'ENOENT') throw error
      })
      await syncFolder(reached.dir)
    })
    send(res, 204)
  }

  async function claimTicket(req, res) {
    const id = await fieldOf(req, MAX_TICKET_BODY, 'ticket')
    if (typeof id !== 'string' || !TICKET.test(id)) throw new Refusal(400, 'bad-request')
    const path = await tickets?.claim(id)
    if (typeof path !== 'string' || path === '') throw new Refusal(404, 'no-ticket')
    sendJson(res, 200, { path })
  }

  /**
   * The board that a request asks the copies of, when the opened folder holds it. The page never writes the board, so it cannot
   * choose which boards it learns of.
   */
  async function heldBoard(query) {
    const ids = query.getAll('board')
    if (ids.length !== 1 || !isBoardId(ids[0])) throw new Refusal(400, 'bad-request')
    const reached = await reach(rootPath(query), { folder: '', base: 'board.json' }, false)
    const found = reached && (await readWhole(reached.file))
    if (!found || idInBoard(found.bytes) !== ids[0]) throw new Refusal(404, 'no-board')
    return { boardId: ids[0], realRoot: reached.realRoot }
  }

  async function listCopies(res, query) {
    const { boardId, realRoot } = await heldBoard(query)
    const listed = copies ? await copies.list(realRoot, boardId) : []
    // The page asks whether the file is the last save, which the list leaves out when that holds no item.
    sendJson(res, 200, { copies: listed, last: await copies?.last?.(realRoot, boardId).catch(() => undefined) })
  }

  async function readCopy(res, query) {
    const ids = query.getAll('id')
    if (ids.length !== 1 || !COPY_ID.test(ids[0])) throw new Refusal(400, 'bad-request')
    const { boardId } = await heldBoard(query)
    const text = await copies?.read(boardId, ids[0])
    if (text === undefined) throw new Refusal(404, 'no-copy')
    send(res, 200, { 'content-type': 'text/plain; charset=utf-8' }, text)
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
      case `DELETE ${PREFIX}/file`:
        return await remove(req, res, url.searchParams)
      case `POST ${PREFIX}/ticket`:
        return await claimTicket(req, res)
      case `GET ${PREFIX}/copies`:
        return await listCopies(res, url.searchParams)
      case `GET ${PREFIX}/copy`:
        return await readCopy(res, url.searchParams)
    }
    if (ENDPOINTS.includes(url.pathname)) {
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
