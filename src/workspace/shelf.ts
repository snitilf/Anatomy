import { StorageError } from './db'
import {
  checkReadSize,
  checkRemove,
  copyFile,
  FILES,
  FileChangedError,
  filePath,
  KEPT_DIR,
  type CopyFile,
  type FileName,
  type FileStamp,
  type FileVersion,
  type Folder,
  type WriteOptions,
} from './folder'

export interface MemoryFile {
  text: string
  lastModified: number
}

/** Files by name, wherever a stand-in folder keeps them. */
export interface Shelf {
  get(name: string): MemoryFile | undefined
  set(name: string, text: string): void
  delete(name: string): void
}

/** The first 32 bits of the fractions of the roots of the first primes, which are the constants of SHA-256. */
function rootBits(count: number, power: number): number[] {
  const primes: number[] = []
  for (let n = 2; primes.length < count; n++) if (primes.every((p) => n % p !== 0)) primes.push(n)
  return primes.map((p) => {
    const root = p ** power
    return ((root - Math.floor(root)) * 2 ** 32) | 0
  })
}
const START = /* @__PURE__ */ rootBits(8, 1 / 2)
const ROUNDS = /* @__PURE__ */ rootBits(64, 1 / 3)

/**
 * The SHA-256 of `versionOf`, without a wait. A stand-in folder needs it twice: its check and its write are one step, and a
 * test with a stopped clock reads a file without waiting for a thread that the clock does not know.
 */
function versionNow(bytes: Uint8Array): FileVersion {
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 2 ** 29))
  view.setUint32(padded.length - 4, (bytes.length * 8) >>> 0)
  const turn = (x: number, by: number) => (x >>> by) | (x << (32 - by))
  const state = Int32Array.from(START)
  const round = Int32Array.from(ROUNDS)
  const words = new Int32Array(64)
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getInt32(block + i * 4)
    for (let i = 16; i < 64; i++) {
      const [w15, w2, w16, w7] = [words[i - 15] ?? 0, words[i - 2] ?? 0, words[i - 16] ?? 0, words[i - 7] ?? 0]
      words[i] = w16 + (turn(w15, 7) ^ turn(w15, 18) ^ (w15 >>> 3)) + w7 + (turn(w2, 17) ^ turn(w2, 19) ^ (w2 >>> 10))
    }
    let [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = state
    for (let i = 0; i < 64; i++) {
      const one = (h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + (round[i] ?? 0) + (words[i] ?? 0)) | 0
      const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      ;[h, g, f, e, d, c, b, a] = [g, f, e, (d + one) | 0, c, b, a, (one + two) | 0]
    }
    for (const [i, value] of [a, b, c, d, e, f, g, h].entries()) state[i] = (state[i] ?? 0) + value
  }
  return Array.from(state, (word) => (word >>> 0).toString(16).padStart(8, '0')).join('') as FileVersion
}

/** The file that makes the kept folder ignore itself. Written with the first kept file. No caller can name it. */
const IGNORE = { file: `${KEPT_DIR}/.gitignore`, text: '*\n' } as const
/** The version of a file with no bytes. */
const EMPTY_VERSION = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' as FileVersion
const refused = (why: string) => new StorageError('folder', 'Anatomy could not write to the folder.', { cause: new Error(why) })

const isCopy = (name: FileName): name is CopyFile => filePath(name).dir === KEPT_DIR && filePath(name).file.startsWith('copy.')

/**
 * Decides a checked write of a text with the version `next` over a file with the version `found`, null when it is missing.
 * Throws when the file must not be replaced. False when there is nothing to write: the same kept copy is there already.
 */
function mayWrite(name: FileName, next: FileVersion, found: FileVersion | null, { ifVersion }: WriteOptions): boolean {
  if (name === FILES.board) throw refused('Only the agent writes the board.')
  if (isCopy(name)) {
    if (name !== copyFile(next)) throw refused(`${name} is not the name of this text.`)
    if (found === next) return false
    // A crash in the middle of the first write leaves the copy empty. Then there is nothing in it to lose.
    if (found === null || found === EMPTY_VERSION) return true
    throw refused(`${name} holds another text.`)
  }
  if (ifVersion !== undefined && ifVersion !== found) throw new FileChangedError(name, found)
  return true
}

/**
 * The file half of a stand-in folder, with the rules that the server has for a write. `makeRoom` is told of each kept copy before
 * it is written, and throws when the folder has no room for it. Without it there is no limit.
 */
export function shelfFiles(
  shelf: Shelf,
  check: () => void = () => {},
  makeRoom?: (copy: CopyFile) => void,
): Pick<Folder, 'stat' | 'read' | 'write' | 'remove'> {
  const bytesOf = (f: MemoryFile) => new TextEncoder().encode(f.text)
  const stampOf = (f: MemoryFile): FileStamp => ({ lastModified: f.lastModified, size: bytesOf(f).length })
  const versionAt = (name: string): FileVersion | null => {
    const f = shelf.get(name)
    return f ? versionNow(bytesOf(f)) : null
  }
  return {
    async stat(file) {
      check()
      filePath(file)
      const f = shelf.get(file)
      return f ? stampOf(f) : undefined
    },
    async read(file) {
      check()
      filePath(file)
      const f = shelf.get(file)
      if (!f) return undefined
      const bytes = bytesOf(f)
      const stamp = stampOf(f)
      checkReadSize(file, stamp.size)
      return { text: new TextDecoder().decode(bytes), stamp, version: versionNow(bytes) }
    },
    // Nothing waits between the look at the file and the write, so of two writes that name one version exactly one succeeds.
    async write(file, text, options = {}) {
      check()
      const { dir } = filePath(file)
      const version = versionNow(new TextEncoder().encode(text))
      // A kept file is checked also when the write names no version.
      if (options.ifVersion !== undefined || dir === KEPT_DIR) {
        if (!mayWrite(file, version, versionAt(file), options)) return { version }
        if (dir === KEPT_DIR) {
          if (isCopy(file)) makeRoom?.(file)
          if (!shelf.get(IGNORE.file)?.text) shelf.set(IGNORE.file, IGNORE.text)
        }
      }
      shelf.set(file, text)
      return { version }
    },
    async remove(file, { ifVersion }) {
      check()
      checkRemove(file)
      const found = versionAt(file)
      if (found === null) return
      if (found !== ifVersion) throw new FileChangedError(file, found)
      shelf.delete(file)
    },
  }
}
