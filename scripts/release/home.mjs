// The app data folder of Anatomy, and the few safe ways to read and write the files in it.
// Plain Node, no packages, no top-level side effect. The decision is ADR 0011.
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, lstat, mkdir, open, readdir, rename, rm, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix, resolve, win32 } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

/**
 * The app data folder. `ANATOMY_HOME` is for tests only.
 * Nothing is made here: `ensurePrivateFolder` makes the folder when the first file is written.
 */
export function home(env = process.env, platform = process.platform) {
  if (env.ANATOMY_HOME) return resolve(env.ANATOMY_HOME)
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(env.USERPROFILE || homedir(), 'AppData', 'Local')
    return win32.join(local, 'Anatomy')
  }
  const user = env.HOME || homedir()
  if (platform === 'darwin') return posix.join(user, 'Library', 'Application Support', 'Anatomy')
  // The XDG rules: a path that is not absolute is ignored.
  const state = env.XDG_STATE_HOME && posix.isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : posix.join(user, '.local', 'state')
  return posix.join(state, 'anatomy')
}

/** Windows has no user ids and no mode bits. There the profile folder of the user is the protection. */
export const isOwn = (info) => process.getuid === undefined || info.uid === process.getuid()
export const hasNoMode = (info, forbidden) => process.getuid === undefined || (info.mode & forbidden) === 0

export async function ensurePrivateFolder(path) {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isDirectory() || !isOwn(info)) throw new Error(`${path} is not a folder of this user.`)
  if (!hasNoMode(info, 0o077)) await chmod(path, 0o700)
}

export async function isPrivateFolder(path) {
  const info = await lstat(path).catch(() => undefined)
  return info !== undefined && info.isDirectory() && isOwn(info) && hasNoMode(info, 0o022)
}

/** A rename onto a file that another program has open fails on Windows for a moment. */
async function renameWhole(from, to) {
  for (let left = 3; ; left--) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (process.platform !== 'win32' || left === 0 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error
      await delay(50)
    }
  }
}

export async function writePrivate(path, text) {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
  try {
    const handle = await open(temporary, 'wx', 0o600)
    try {
      await handle.writeFile(text)
    } finally {
      await handle.close()
    }
    await renameWhole(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

export async function readPrivate(path, limit, forbidden) {
  let handle
  try {
    // Windows has no O_NOFOLLOW, so a link is refused before the file is opened too.
    if ((await lstat(path)).isSymbolicLink()) return undefined
    // Opened without following a link and without waiting, so a link or a pipe swapped in after the check is still refused.
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    const info = await handle.stat()
    // A hard link is another name of a file that may be somewhere else, so it is refused like a symbolic link.
    if (!info.isFile() || info.nlink !== 1 || !isOwn(info) || !hasNoMode(info, forbidden) || info.size >= limit) return undefined
    const bytes = Buffer.alloc(info.size)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    return bytes.toString('utf8', 0, bytesRead)
  } catch {
    return undefined
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export async function removeOld(folder, name, maxAge) {
  for (const entry of await readdir(folder)) {
    if (!name.test(entry)) continue
    const file = join(folder, entry)
    const info = await lstat(file).catch(() => undefined)
    if (info && Math.abs(Date.now() - info.mtimeMs) > maxAge) await unlink(file).catch(() => undefined)
  }
}
