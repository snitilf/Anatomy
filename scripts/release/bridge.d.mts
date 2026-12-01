import type { IncomingMessage, ServerResponse } from 'node:http'

export interface Bridge {
  /** The secret of this server run. The page sends it in the header `X-Anatomy-Bridge`. */
  token: string
  /** The page with the token in a meta tag and the policy `connect-src 'self'`. Throws when the policy has no `connect-src 'none'`. */
  page: (html: string) => string
  /** Answers a request for the bridge and resolves `true`. Resolves `false` for any other request. */
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>
}

export function createBridge(): Bridge
