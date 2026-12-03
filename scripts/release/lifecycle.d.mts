import type { IncomingMessage } from 'node:http'

export interface ServerState {
  port: number
  instance: string
  pid: number
  version: string
  stopKey: string
  background: boolean
  startedAt: string
}

export interface IdleCounter {
  /** A request came in. */
  seen: () => void
  /** True when `limit` ticks passed with no `seen()`. */
  tick: () => boolean
}

export function idleCounter(limit?: number): IdleCounter

/** Ticks every 30 seconds and calls `stop` once, after 10 quiet ticks. A tick while `isBusy()` is not quiet. */
export function watchIdle(stop: () => void, isBusy?: () => boolean): { seen: () => void; end: () => void }

/** The state of the running server. `undefined` when there is none, when it is not safe to trust, or when its process is gone. */
export function readState(homeDir: string): Promise<ServerState | undefined>
export function writeState(homeDir: string, state: ServerState): Promise<void>
/** Removes the state file only while it still names this instance. */
export function clearState(homeDir: string, instance: string): Promise<void>

/** Removes the temporary state files that a crash left. */
export function sweepState(homeDir: string): Promise<void>

/** The version in the `package.json` of a folder, or `unknown`. */
export function versionIn(folder: string): Promise<string>

/** Whether a request may stop the server that holds this key. */
export function mayStop(req: Pick<IncomingMessage, 'headers'>, stopKey: string): boolean

/** Appends to `<home>/server.log`, which starts again above 1 MB. One entry is at most 1 MB. Never throws. */
export function logError(homeDir: string, text: string): void
