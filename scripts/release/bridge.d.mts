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

export interface BridgeOptions {
  /** Turns a launch ticket (32 hex characters) into the path of a folder, once. Without it, no ticket is known. */
  tickets?: { claim(id: string): Promise<string | undefined> }
  /** Keeps the safety copies of the layers that are written. Without it, there are none. */
  copies?: CopyStore
}

export function createBridge(options?: BridgeOptions): Bridge
