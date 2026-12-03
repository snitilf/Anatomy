// The life of the local server: the state file that a launcher finds it by, the right to stop it, the idle stop, and the error log.
// Plain Node, no packages, no top-level side effect. The decision is ADR 0011.
import { createHash, timingSafeEqual } from 'node:crypto'
import { closeSync, constants, fchmodSync, fstatSync, ftruncateSync, lstatSync, openSync, writeSync } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { ensurePrivateFolder, hasNoMode, isOwn, readPrivate, removeOld, writePrivate } from './home.mjs'

const TICK_MS = 30_000
const MAX_STATE_BYTES = 4096
/** A temporary state file that a crash left. A younger one may be a write that runs. */
const STATE_LEFTOVER = /^server\.json\.[0-9a-f]{16}\.tmp$/
const MAX_LEFTOVER_AGE_MS = 5 * 60_000
const MAX_LOG_BYTES = 1_000_000
const HEX_32 = /^[0-9a-f]{32}$/
/** A version is printed in a terminal, so it holds no other character. */
const VERSION = /^[0-9A-Za-z.+-]{1,64}$/
/** The form of `toISOString`. `Date.parse` alone takes text with any character in it. */
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/

export function idleCounter(limit = 10) {
  let quiet = 0
  return {
    seen() {
      quiet = 0
    },
    tick() {
      quiet += 1
      return quiet >= limit
    },
  }
}

/** Ticks count awake time: a computer that sleeps does not tick, and one late tick comes when it wakes. */
export function watchIdle(stop, isBusy = () => false) {
  const idle = idleCounter()
  const timer = setInterval(() => {
    if (isBusy()) {
      idle.seen()
      return
    }
    if (!idle.tick()) return
    clearInterval(timer)
    stop()
  }, TICK_MS)
  return { seen: idle.seen, end: () => clearInterval(timer) }
}

const stateFile = (homeDir) => join(homeDir, 'server.json')

/** The state in a text, with its own fields only, or `undefined` when one of them has another form. */
function parseState(text) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  const { port, instance, pid, version, stopKey, background, startedAt } = value ?? {}
  const good =
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65_535 &&
    typeof instance === 'string' &&
    HEX_32.test(instance) &&
    Number.isInteger(pid) &&
    pid >= 1 &&
    typeof version === 'string' &&
    VERSION.test(version) &&
    typeof stopKey === 'string' &&
    HEX_32.test(stopKey) &&
    typeof background === 'boolean' &&
    typeof startedAt === 'string' &&
    ISO_TIME.test(startedAt) &&
    Number.isFinite(Date.parse(startedAt))
  return good ? { port, instance, pid, version, stopKey, background, startedAt } : undefined
}

async function recorded(homeDir) {
  const text = await readPrivate(stateFile(homeDir), MAX_STATE_BYTES, 0o077)
  return text === undefined ? undefined : parseState(text)
}

/** Only a process that surely does not exist is gone. In a sandbox the question itself is refused, and the answer is then "not gone". */
function isGone(pid) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error?.code === 'ESRCH'
  }
}

export async function readState(homeDir) {
  const state = await recorded(homeDir)
  return state && !isGone(state.pid) ? state : undefined
}

export async function writeState(homeDir, state) {
  await ensurePrivateFolder(homeDir)
  await writePrivate(stateFile(homeDir), `${JSON.stringify(state)}\n`)
}

export async function clearState(homeDir, instance) {
  if ((await recorded(homeDir))?.instance === instance) await unlink(stateFile(homeDir)).catch(() => undefined)
}

export const sweepState = (homeDir) => removeOld(homeDir, STATE_LEFTOVER, MAX_LEFTOVER_AGE_MS)

export async function versionIn(folder) {
  try {
    const version = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))?.version
    return typeof version === 'string' && VERSION.test(version) ? version : 'unknown'
  } catch {
    return 'unknown'
  }
}

const sha256 = (text) => createHash('sha256').update(text).digest()

/** A browser adds `Origin` or `Sec-Fetch-Site` to a POST, and no browser has a reason to send this request. */
export function mayStop(req, stopKey) {
  if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) return false
  const sent = req.headers['x-anatomy-stop']
  return typeof sent === 'string' && timingSafeEqual(sha256(sent), sha256(stopKey))
}

/** Written at once and not in a promise, because the process may be about to end. */
export function logError(homeDir, text) {
  const file = join(homeDir, 'server.log')
  let handle
  try {
    // Windows has no O_NOFOLLOW, so a link is refused before the file is opened too.
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return
    const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    handle = openSync(file, flags, 0o600)
    const info = fstatSync(handle)
    if (!info.isFile() || info.nlink !== 1 || !isOwn(info)) return
    if (!hasNoMode(info, 0o077)) fchmodSync(handle, 0o600)
    if (info.size > MAX_LOG_BYTES) ftruncateSync(handle)
    const entry = Buffer.from(`${new Date().toISOString()} ${text}`).subarray(0, MAX_LOG_BYTES - 1)
    writeSync(handle, Buffer.concat([entry, Buffer.from('\n')]))
  } catch {
    // A log that cannot be written must not stop the server.
  } finally {
    if (handle !== undefined) closeSync(handle)
  }
}
