/** The app data folder of Anatomy on this computer. It is not made here: `ensurePrivateFolder` makes it. */
export function home(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): string

/** Makes a folder for this user only (mode 0700). Throws when the path is a link, not a folder, or of another user. */
export function ensurePrivateFolder(path: string): Promise<void>

/** Whether the path is a folder, not a link, of this user, that no other user can write to. */
export function isPrivateFolder(path: string): Promise<boolean>

/** Writes a file whole or not at all, with mode 0600. A link at the path is replaced and never followed. */
export function writePrivate(path: string, text: string): Promise<void>

/**
 * The text of a plain file of this user with one name, no mode bit of `forbidden`, and fewer bytes than `limit`.
 * `undefined` for anything else.
 */
export function readPrivate(path: string, limit: number, forbidden: number): Promise<string | undefined>

/** Whether this user owns the file or folder. Always true on Windows, which has no user ids. */
export function isOwn(info: { uid: number }): boolean

/** Whether the file has no mode bit of `forbidden`. Always true on Windows, which has no mode bits. */
export function hasNoMode(info: { mode: number }, forbidden: number): boolean

/** Removes the entries of a folder whose whole name matches and that are older than `maxAge` milliseconds. Never follows a link. */
export function removeOld(folder: string, name: RegExp, maxAge: number): Promise<void>
