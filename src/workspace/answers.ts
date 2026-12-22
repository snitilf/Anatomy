import type { FileVersion } from './folder'

/*
 * What the page accepts of the few small answers of the folder bridge, and of the two small records it keeps.
 * Each reader returns the fields the page uses, or `undefined` for anything else. A server of a later version may answer with
 * more, so a field that is not read is left out and never refused. These are hand-written so that the first script holds no schema library.
 */

/** What the server tells of a folder it opened. `folder` names the folder that the path led to. A server of 0.2.0 does not tell it. */
export interface Opened {
  root: string
  name: string
  folder?: string | undefined
  path?: string | undefined
}

export interface Stamp {
  lastModified: number
  size: number
}

/** One entry of the list of safety copies. */
export interface ListedCopy {
  id: string
  folder: string
  here: boolean
  savedAt: Date
  items: number
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === 'string'
const isOptionalText = (v: unknown): v is string | undefined => v === undefined || typeof v === 'string'
/** A number that JSON can carry: not NaN and not infinite. */
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const VERSION = /^[0-9a-f]{64}$/
const COPY_ID = /^[0-9a-f]{32}$/
/** A date and a time with seconds, then `Z` or an offset: RFC 3339, with leap days checked and seconds up to 59. */
const DATE_TIME =
  /^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|02-(?:0[1-9]|1\d|2[0-8])))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/

export const readVersion = (v: unknown): FileVersion | undefined => (isText(v) && VERSION.test(v) ? (v as FileVersion) : undefined)

export function readOpened(v: unknown): Opened | undefined {
  if (!isRecord(v) || !isText(v.root) || !isText(v.name) || !isOptionalText(v.folder) || !isOptionalText(v.path)) return undefined
  const out: Opened = { root: v.root, name: v.name }
  if (v.folder !== undefined) out.folder = v.folder
  if (v.path !== undefined) out.path = v.path
  return out
}

export const readStamp = (v: unknown): Stamp | undefined =>
  isRecord(v) && isNumber(v.lastModified) && isNumber(v.size) ? { lastModified: v.lastModified, size: v.size } : undefined

/** The code of any refusal of the bridge. It reads only the code, so it keeps a refusal that tells more, such as the version of a changed file. */
export const readFailure = (v: unknown): string | undefined => (isRecord(v) && isText(v.error) ? v.error : undefined)

export function readListedCopy(v: unknown): ListedCopy | undefined {
  if (!isRecord(v) || !isText(v.id) || !COPY_ID.test(v.id) || !isText(v.folder) || typeof v.here !== 'boolean') return undefined
  if (!isText(v.savedAt) || !DATE_TIME.test(v.savedAt) || !Number.isSafeInteger(v.items) || (v.items as number) < 0) return undefined
  return { id: v.id, folder: v.folder, here: v.here, savedAt: new Date(v.savedAt), items: v.items as number }
}

/** The answer to a write or a removal of a file that is another version. `version` is null when the file is not there. */
export function readChanged(v: unknown): { error: 'changed'; version: FileVersion | null } | undefined {
  if (!isRecord(v) || v.error !== 'changed') return undefined
  if (v.version === 'none') return { error: 'changed', version: null }
  const version = readVersion(v.version)
  return version === undefined ? undefined : { error: 'changed', version }
}

/** What is kept to open the same folder after a reload: its path. */
export const readBridgePath = (v: unknown): string | undefined => (isRecord(v) && isText(v.bridgePath) ? v.bridgePath : undefined)

/** The folder of a launch ticket. */
export const readClaimed = (v: unknown): string | undefined => (isRecord(v) && isText(v.path) ? v.path : undefined)
