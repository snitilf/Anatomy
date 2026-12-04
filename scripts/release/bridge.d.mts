import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CopyStore } from './copies.mjs'

export interface Bridge {
  /** The secret of this server run. The page sends it in the header `X-Anatomy-Bridge`. */
  token: string
  /** The page with the token in a meta tag and the policy `connect-src 'self'`. Throws when the policy has no `connect-src 'none'`. */
  page: (html: string) => string
  /** Answers a request for the bridge and resolves `true`. Resolves `false` for any other request. */
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>
}

/** The name of a project folder, made of its real path: 64 hex characters. */
export function folderKey(realRoot: string): string

/** Whether `Host` names this server: `127.0.0.1` or `localhost` with the port of the socket. */
export function isOwnHost(req: IncomingMessage): boolean

/** Every field of a layer of this format. The same list as `LAYER_KEYS` in `src/workspace/kept.ts`. */
export const LAYER_KEYS: readonly string[]

/** Each value of the user's work in the text of a layer. The same rule as `workIn` in `src/workspace/kept.ts`. */
export function workIn(text: string): Set<string> | undefined

/** The kept copies that go to make room for one more. The same rule as `copiesToRemove` in `src/workspace/kept.ts`. */
export function copiesToRemove(copies: readonly { base: string; time: number; work: ReadonlySet<string> | undefined }[]): string[] | undefined

export interface BridgeOptions {
  /** Turns a launch ticket (32 hex characters) into the path of a folder, once. Without it, no ticket is known. */
  tickets?: { claim(id: string): Promise<string | undefined> }
  /** Keeps the safety copies of the layers that are written. Without it, there are none. */
  copies?: CopyStore
}

export function createBridge(options?: BridgeOptions): Bridge
