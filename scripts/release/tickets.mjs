// Launch tickets. The command writes a ticket that names a project folder, and the page that the command opens claims it through the bridge.
// A ticket works once and for 5 minutes. It keeps another site from asking the bridge to open a folder (ADR 0011).
import { randomBytes } from 'node:crypto'
import { lstat, readdir, rename, rm, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { ensurePrivateFolder, isPrivateFolder, readPrivate, writePrivate } from './home.mjs'

const ID = /^[0-9a-f]{32}$/
/** A ticket, a ticket that is being claimed, and a temporary file of either. Nothing else in the folder is ever removed. */
const OWN_NAME = /^[0-9a-f]{32}\.(?:json|claimed|json\.[0-9a-f]{16}\.tmp)$/
const MAX_AGE_MS = 5 * 60_000
/** A ticket must be under this size in bytes. */
const MAX_BYTES = 4096

const isFolderPath = (path) => typeof path === 'string' && isAbsolute(path) && !path.includes('\0')

/** The folder a ticket file names, when it is well formed and young enough. */
function pathOf(text) {
  let ticket
  try {
    ticket = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isFolderPath(ticket?.path) || typeof ticket.issuedAt !== 'string') return undefined
  const age = Date.now() - Date.parse(ticket.issuedAt)
  // A time that cannot be read gives NaN, which fails both checks. A time in the future would live too long.
  return age >= 0 && age <= MAX_AGE_MS ? ticket.path : undefined
}

export function ticketStore(homeDir) {
  const folder = join(homeDir, 'tickets')

  async function ensureFolder() {
    await ensurePrivateFolder(homeDir)
    await ensurePrivateFolder(folder)
  }

  return {
    async issue(path) {
      if (!isFolderPath(path)) throw new Error('A launch ticket needs an absolute path.')
      const text = JSON.stringify({ path, issuedAt: new Date().toISOString() })
      if (Buffer.byteLength(text) >= MAX_BYTES) throw new Error('The path is too long for a launch ticket.')
      await ensureFolder()
      const id = randomBytes(16).toString('hex')
      await writePrivate(join(folder, `${id}.json`), text)
      return id
    },

    async claim(id) {
      if (typeof id !== 'string' || !ID.test(id) || !(await isPrivateFolder(folder))) return undefined
      const claimed = join(folder, `${id}.claimed`)
      try {
        // The rename is the claim: of two at once, one finds no file. It moves a link itself and never what the link points to.
        await rename(join(folder, `${id}.json`), claimed)
      } catch {
        return undefined
      }
      const text = await readPrivate(claimed, MAX_BYTES, 0o022)
      await rm(claimed, { force: true }).catch(() => undefined)
      return text === undefined ? undefined : pathOf(text)
    },

    async sweep() {
      await ensureFolder()
      for (const name of await readdir(folder)) {
        if (!OWN_NAME.test(name)) continue
        const file = join(folder, name)
        const info = await lstat(file).catch(() => undefined)
        if (info && Math.abs(Date.now() - info.mtimeMs) > MAX_AGE_MS) await unlink(file).catch(() => undefined)
      }
    },
  }
}
