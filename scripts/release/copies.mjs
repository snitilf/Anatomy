// Safety copies of the user's layers in the app data folder, so a note outlives `git clean -fdx`. They are copies only: the working
// file is in the project, and nothing here is needed to open it. The decision is ADR 0013.
// Plain Node, no packages, no top-level side effect. Every rule has a test in `scripts/copies.test.ts`.
import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, lstat, open, readdir, rename, rm, unlink, utimes } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { folderKey } from './bridge.mjs'
import { ensurePrivateFolder, hasNoMode, isOwn, isPrivateFolder, readPrivate, removeOld } from './home.mjs'

const SPACING_MS = 10 * 60_000
const MAX_DATED = 30
const MAX_LISTED_HERE = 5
/** The most bytes of one copy: the size limit of a layer. */
const MAX_BYTES = 16_000_000
/**
 * The most bytes of a text whose items are read. A layer of a person is far below it: 1000 items with 2000 characters each are 2 MB.
 * A hostile text of the 16 MB that a layer may have takes over 1 GB of memory to read.
 */
const MAX_READ_BYTES = 8_000_000
/** The most items of a layer that are counted, and the most characters of an ID. A layer that Anatomy can open has under 3000 items. */
const MAX_ITEMS = 10_000
const MAX_ID_LENGTH = 64
const MAX_PATH_FILE_BYTES = 65_536
const WAIT_MS = 10_000
/** The most bytes of text that wait for a disk that hangs. Above it, the oldest go. */
const MAX_WAITING_BYTES = 64_000_000
const OTHERS_WRITE = 0o022
/** The rule of the bridge for a board ID, kept here too: this file makes a path of it and does not rely on its caller. */
const BOARD_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_BOARD_ID_LENGTH = 64
/** `<folder key>.latest.json`, or `<folder key>.<number>.<time of the save>.json`. A higher number was kept later, whatever the clock said. */
const COPY_NAME = /^([0-9a-f]{16})\.(?:latest|(\d{6,9})\.(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z))\.json$/
const MAX_NUMBER = 999_999_999
const isVersion = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
/** The board ID at the start of a text, before any other list or object. Anatomy writes it third. */
const BOARD_ID_AT_START = /^\s*\{[^[\]{}]*?"boardId"\s*:\s*"([^"\\]*)"/
const START_BYTES = 1000
const LEFTOVER = /^[0-9a-f]{16}\.(?:latest|folder)\.json\.[0-9a-f]{16}\.tmp$/
const MAX_LEFTOVER_AGE_MS = 5 * 60_000
/** The last time that `toISOString` writes with a year of 4 digits. */
const MAX_TIME = Date.UTC(9999, 11, 31, 23, 59, 59, 999)

const isBoardId = (value) => typeof value === 'string' && value.length <= MAX_BOARD_ID_LENGTH && BOARD_ID.test(value)
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const keyOf = (rootPath) => folderKey(rootPath).slice(0, 16)
/** The ID goes with the save and not with the file, so it stays when the latest copy becomes a dated one. */
const idOf = (boardId, key, savedAt) => sha256(`${boardId}/${key}/${savedAt}`).slice(0, 32)

/** One field of a value from a file. Never an inherited one. */
const own = (value, field) => (typeof value === 'object' && value !== null && Object.hasOwn(value, field) ? value[field] : undefined)

function parse(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const isMissing = (error) => error?.code === 'ENOENT'
const lstatOrUndefined = (path) =>
  lstat(path).catch((error) => {
    if (isMissing(error)) return undefined
    throw error
  })

/** A plain file of this user with one name. */
const isOwnFile = (info) => info.isFile() && info.nlink === 1 && isOwn(info)
const isReadable = (info) => isOwnFile(info) && hasNoMode(info, OTHERS_WRITE) && info.size > 0 && info.size <= MAX_BYTES

/** The time of a save, from the time of its file. Not every file system keeps a part of a millisecond. */
function timeOf(info) {
  const time = Math.round(info.mtimeMs)
  return time >= 0 && time <= MAX_TIME ? time : 0
}

const timeInName = (time) => new Date(time).toISOString().replaceAll(':', '-')
const timeFromName = (text) => Date.parse(text.replace(/T(\d\d)-(\d\d)-/, 'T$1:$2:'))

/**
 * The IDs of the user's items in a layer, or undefined when they cannot be read. Nothing but IDs is looked at. A layer is data that
 * another program may have written, so every part of it may have another form.
 */
function itemIds(layer) {
  if (typeof layer !== 'object' || layer === null) return undefined
  const ids = new Set()
  const take = (id) => {
    ids.add(id)
    return typeof id === 'string' && id.length <= MAX_ID_LENGTH && ids.size <= MAX_ITEMS
  }
  for (const name of ['notes', 'links', 'marks', 'proposals', 'reconnects', 'archive']) {
    const list = own(layer, name)
    if (list === undefined) continue
    if (!Array.isArray(list)) return undefined
    if (!list.every((item) => take(own(name === 'archive' ? own(item, 'item') : item, 'id')))) return undefined
  }
  return ids
}

/** The board ID and the items of a text. The parsed text is not held, so two large ones are never in memory at once. */
function readText(bytes, text) {
  if (bytes.length > MAX_READ_BYTES) return { boardId: BOARD_ID_AT_START.exec(bytes.toString('utf8', 0, START_BYTES))?.[1], ids: undefined }
  const layer = parse(text)
  return { boardId: own(layer, 'boardId'), ids: itemIds(layer) }
}

/** Whether a layer with these items no longer holds one that the text before it holds. What cannot be read may have held one. */
function dropsItems(textBefore, after) {
  const before = after && itemIds(parse(textBefore))
  return before === undefined || !before.isSubsetOf(after)
}

/**
 * Which of too many dated copies, the newest first, loses the least: the one with the fewest items that no other copy holds. An empty
 * one goes before all. One that cannot be read goes after those that lose nothing, because it may hold something. Of several, it is the
 * one whose neighbours are closest in time, and of those the oldest. So the oldest of all goes only when nothing else loses as little.
 */
function leastLoss(dated, itemsOf) {
  const holders = new Map()
  for (const items of itemsOf.values()) for (const id of items ?? []) holders.set(id, (holders.get(id) ?? 0) + 1)
  const lossOf = (items) => {
    if (items === undefined) return 0.5
    return items.size === 0 ? -1 : [...items].filter((id) => holders.get(id) === 1).length
  }
  let found = { at: -1, loss: Infinity, room: Infinity }
  for (let at = 1; at < dated.length; at++) {
    const loss = lossOf(itemsOf.get(dated[at].name))
    const room = at + 1 < dated.length ? Math.abs(dated[at - 1].savedAt - dated[at + 1].savedAt) : Infinity
    if (loss < found.loss || (loss === found.loss && room <= found.room)) found = { at, loss, room }
  }
  return found.at
}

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
 * Writes a file for this user only, whole or not at all, with the time of the save. `beforeRename` runs when the bytes are on disk,
 * and nothing is replaced when it throws. A link at the path is replaced and never followed.
 */
async function writeWhole(path, bytes, time, beforeRename) {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
  try {
    const handle = await open(temporary, 'wx', 0o600)
    try {
      await handle.writeFile(bytes)
      await handle.utimes(new Date(time), new Date(time))
      await handle.sync()
    } finally {
      await handle.close()
    }
    await beforeRename?.()
    // A rename replaces anything but a folder. A folder that someone put here is moved away, with all that is in it.
    if ((await lstatOrUndefined(path))?.isDirectory()) await rename(path, `${path}.${randomBytes(8).toString('hex')}.aside`)
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

/** The dated copies of each folder of a board, the last one kept first. */
async function datedCopies(dir) {
  const folders = new Map()
  for (const name of await readdir(dir)) {
    const [, key, number, time] = COPY_NAME.exec(name) ?? []
    if (key === undefined) continue
    if (!folders.has(key)) folders.set(key, [])
    const savedAt = number === undefined ? undefined : timeFromName(time)
    if (Number.isFinite(savedAt)) folders.get(key).push({ name, number: Number(number), savedAt })
  }
  for (const dated of folders.values()) dated.sort((a, b) => b.number - a.number || b.savedAt - a.savedAt)
  return folders
}

/**
 * Runs works one after the other. So one disk that hangs holds one work and not every thread of the server, and a list has the save
 * before it. A caller waits for a limited time: `late` gives its answer then.
 */
function line(waitMs) {
  let last = Promise.resolve()
  return (work, late) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => late(resolve, reject), waitMs)
      const turn = last.then(work).finally(() => clearTimeout(timer))
      turn.then(resolve, reject)
      last = turn.catch(() => undefined)
    })
}

export function copyStore(homeDir, { now = Date.now, log, waitMs = WAIT_MS } = {}) {
  const top = join(homeDir, 'copies')
  const inLine = line(waitMs)
  /** The texts that wait for their turn, the oldest first. */
  const waiting = new Set()
  /** The items of the copies of the folder that was thinned last, by path. Nothing depends on it: without it they are read again. */
  const counted = new Map()
  let logged = false

  function failed(error) {
    if (logged) return
    logged = true
    try {
      log?.(`A safety copy could not be kept. Saving in the project is not affected. ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // A copy that fails never fails anything else, and neither does its log.
    }
  }

  async function writePath(dir, key, rootPath) {
    const file = join(dir, `${key}.folder.json`)
    const text = JSON.stringify({ path: rootPath })
    if ((await readPrivate(file, MAX_PATH_FILE_BYTES, 0o077)) !== text) await writeWhole(file, text, now())
  }

  /** The path that a key stands for. The file is believed only when the key is the hash of its path. */
  async function pathOf(dir, key) {
    const path = own(parse(await readPrivate(join(dir, `${key}.folder.json`), MAX_PATH_FILE_BYTES, OTHERS_WRITE)), 'path')
    return typeof path === 'string' && isAbsolute(path) && keyOf(path) === key ? path : undefined
  }

  /**
   * `replaced` is the version of the file that the save replaced in the project (null: there was none). When it is not the last copy,
   * a program put that file there: a checkout of git, a sync service, a clean. The last copy is what the windows wrote, so it is kept
   * as a dated copy now, and no spacing waits for it. A text that only changed words is no such case.
   */
  async function keepNow(rootPath, bytes, replaced) {
    const text = bytes.toString('utf8')
    const { boardId, ids } = readText(bytes, text)
    if (!isBoardId(boardId)) return
    const dir = join(top, boardId)
    for (const folder of [homeDir, top, dir]) await ensurePrivateFolder(folder)
    const key = keyOf(rootPath)
    await writePath(dir, key, rootPath)

    const latest = join(dir, `${key}.latest.json`)
    const found = await lstatOrUndefined(latest)
    // Anything but a plain file of this user is not a copy, and is replaced.
    const before = found && isOwnFile(found) && found.size > 0 ? found : undefined
    if (before && !hasNoMode(before, 0o077)) await chmod(latest, 0o600)
    const textBefore = before && (await readPrivate(latest, MAX_BYTES + 1, 0o077))
    if (textBefore === text) return

    const dated = (await datedCopies(dir)).get(key) ?? []
    const taken = new Set(dated.map((copy) => copy.savedAt))
    if (before) taken.add(timeOf(before))
    let savedAt = Math.min(Math.max(now(), 0), MAX_TIME)
    while (taken.has(savedAt)) savedAt += 1

    await writeWhole(latest, bytes, savedAt, async () => {
      if (!before) return
      const drops = textBefore === undefined || before.size > MAX_READ_BYTES || dropsItems(textBefore, ids)
      const lastOne = typeof textBefore === 'string' ? createHash('sha256').update(textBefore).digest('hex') : undefined
      const outside = lastOne !== undefined && (isVersion(replaced) ? lastOne !== replaced : replaced === null)
      if (!drops && !outside && !(await isDue(dir, dated))) return
      // Someone may have put a name with the highest number here. Then the time gives the order.
      const number = Math.min((dated[0]?.number ?? 0) + 1, MAX_NUMBER)
      const name = `${key}.${String(number).padStart(6, '0')}.${timeInName(timeOf(before))}.json`
      await rename(latest, join(dir, name))
      dated.unshift({ name, number, savedAt: timeOf(before) })
      // The time of the save is in the name, and the time of the file says when it was kept.
      await utimes(join(dir, name), new Date(now()), new Date(now()))
    })
    await syncFolder(dir)
    await removeOld(dir, LEFTOVER, MAX_LEFTOVER_AGE_MS)
    // In a turn of its own, after the copies that wait. So neither a save nor a stop waits for it.
    if (dated.length > MAX_DATED)
      void inLine(
        () => thin(dir, key).catch(failed),
        (resolve) => resolve(undefined),
      )
  }

  /**
   * The items of the latest copy and the dated ones, by name, and nothing for what is not a copy. Undefined when a copy came to wait:
   * it goes first, and the next thinning goes on from here. At twice the limit it has to wait.
   */
  async function countItems(dir, key, dated) {
    const names = [...dated.map(({ name }) => name).toReversed(), `${key}.latest.json`]
    const paths = new Set(names.map((name) => join(dir, name)))
    for (const path of counted.keys()) if (!paths.has(path)) counted.delete(path)
    const itemsOf = new Map()
    for (const name of names) {
      const path = join(dir, name)
      const info = await lstatOrUndefined(path)
      if (!info || !isOwnFile(info)) continue
      const stamp = `${info.ino} ${info.size} ${info.ctimeMs}`
      if (counted.get(path)?.stamp !== stamp) {
        counted.set(path, { stamp, items: itemIds(parse(await readPrivate(path, MAX_READ_BYTES + 1, OTHERS_WRITE))) })
        if (waiting.size > 0 && dated.length <= 2 * MAX_DATED) return undefined
      }
      itemsOf.set(name, counted.get(path).items)
    }
    return itemsOf
  }

  /** Removes the dated copies of a folder that are too many, each time the one that loses the least. */
  async function thin(dir, key) {
    const read = async () => (await datedCopies(dir)).get(key) ?? []
    const all = await read()
    const itemsOf = await countItems(dir, key, all)
    if (!itemsOf) return
    const names = new Set(all.map(({ name }) => name))
    const dated = all.filter(({ name }) => itemsOf.has(name))
    while (dated.length > MAX_DATED) {
      const [{ name }] = dated.splice(leastLoss(dated, itemsOf), 1)
      // Another server may have kept or removed a copy meanwhile. What was counted no longer holds then.
      const now = await read()
      if (now.length !== names.size || !now.every((copy) => names.has(copy.name))) return
      try {
        await unlink(join(dir, name))
      } catch {
        // It stays and still holds its items, so another one goes. Or it is gone, and then the names tell.
        continue
      }
      names.delete(name)
      itemsOf.delete(name)
    }
  }

  /** Whether the last dated copy was kept 10 minutes ago or more. A clock that went back also makes it due, once. */
  async function isDue(dir, [last]) {
    const info = last && (await lstatOrUndefined(join(dir, last.name)))
    return !info || Math.abs(now() - Math.round(info.mtimeMs)) >= SPACING_MS
  }

  /** Every copy of a board that can be read, by folder: the latest one first, then the dated ones. */
  async function copiesOf(boardId) {
    const copies = new Map()
    if (!isBoardId(boardId)) return { dir: '', copies }
    const dir = join(top, boardId)
    for (const folder of [homeDir, top, dir]) if (!(await isPrivateFolder(folder))) return { dir, copies }
    for (const [key, dated] of await datedCopies(dir)) {
      const found = []
      for (const { name, savedAt } of [{ name: `${key}.latest.json` }, ...dated]) {
        const path = join(dir, name)
        const info = await lstatOrUndefined(path)
        if (!info || !isReadable(info)) continue
        const time = savedAt ?? timeOf(info)
        found.push({ path, id: idOf(boardId, key, time), savedAt: time })
      }
      copies.set(key, found)
    }
    return { dir, copies }
  }

  /**
   * The copies with items in them, newest first, read one at a time. The page writes an empty layer when a board opens, and a copy of
   * that is no offer. `enough` ends the reading early.
   */
  async function withItems(found, enough) {
    const offers = []
    for (const copy of found) {
      if (enough(offers)) break
      const items = itemIds(parse(await readPrivate(copy.path, MAX_READ_BYTES + 1, OTHERS_WRITE)))?.size
      if (items) offers.push({ ...copy, items })
    }
    return offers
  }

  /** The newest copies of the folder that asks. The one with the most items is among them: it may be from before a loss. */
  function newestAndFullest(offers) {
    const newest = offers.slice(0, MAX_LISTED_HERE)
    const fullest = offers.reduce((best, copy) => (copy.items > best.items ? copy : best), offers[0])
    return offers.indexOf(fullest) < MAX_LISTED_HERE ? newest : [...newest.slice(0, -1), fullest]
  }

  async function listNow(rootPath, boardId, isLate) {
    const here = keyOf(rootPath)
    const { dir, copies } = await copiesOf(boardId)
    const entry =
      (folder) =>
      ({ id, savedAt, items }) => ({ id, folder, here: folder === rootPath, savedAt, items })
    const mine = newestAndFullest(await withItems(copies.get(here) ?? [], isLate)).map(entry(rootPath))
    const others = []
    for (const [key, found] of copies) {
      const folder = key === here ? undefined : await pathOf(dir, key)
      if (folder === undefined) continue
      others.push(...(await withItems(found, (offers) => offers.length > 0 || isLate())).map(entry(folder)))
    }
    others.sort((a, b) => b.savedAt - a.savedAt)
    return [...mine, ...others].map((copy) => ({ ...copy, savedAt: new Date(copy.savedAt).toISOString() }))
  }

  /** The version of the latest copy of this folder: the hash of the bytes that were saved last. */
  async function lastNow(rootPath, boardId) {
    const { dir, copies } = await copiesOf(boardId)
    const latest = join(dir, `${keyOf(rootPath)}.latest.json`)
    if (!copies.get(keyOf(rootPath))?.some((copy) => copy.path === latest)) return undefined
    const text = await readPrivate(latest, MAX_BYTES + 1, OTHERS_WRITE)
    return text === undefined ? undefined : sha256(text)
  }

  async function readNow(boardId, id) {
    const { copies } = await copiesOf(boardId)
    const copy = [...copies.values()].flat().find((found) => found.id === id)
    return copy && (await readPrivate(copy.path, MAX_BYTES + 1, OTHERS_WRITE))
  }

  /** A question that waited too long is not asked any more. */
  function ask(question) {
    let late = false
    return inLine(
      () => (late ? undefined : question(() => late)),
      (_resolve, reject) => {
        late = true
        reject(new Error('The safety copies are busy.'))
      },
    )
  }

  return {
    keep(rootPath, bytes, replaced) {
      const entry = { bytes, replaced }
      waiting.add(entry)
      let held = 0
      for (const { bytes: text } of waiting) held += text.length
      for (const oldest of waiting) {
        if (held <= MAX_WAITING_BYTES) break
        held -= oldest.bytes.length
        waiting.delete(oldest)
        oldest.bytes = undefined
        failed(new Error('The disk is too slow.'))
      }
      const work = async () => {
        waiting.delete(entry)
        // The answer to the save goes out first.
        await new Promise((resolve) => setImmediate(resolve))
        try {
          if (entry.bytes) await keepNow(rootPath, entry.bytes, entry.replaced)
        } catch (error) {
          failed(error)
        }
        entry.bytes = undefined
      }
      return inLine(work, (resolve) => resolve(undefined))
    },
    list: (rootPath, boardId) => ask((isLate) => listNow(rootPath, boardId, isLate)),
    read: (boardId, id) => ask(() => readNow(boardId, id)),
    last: (rootPath, boardId) => ask(() => lastNow(rootPath, boardId)),
  }
}
