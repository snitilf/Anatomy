// Ends a server that a test run started once that run is gone. Preload it: `node --import ./scripts/test/exitWithParent.ts <server>`.
// The run holds the other end of stdin, so the system closes it however the run ends, `kill -9` included, when no handler of the run
// gets to stop anything. Never preload it for a server that a user starts: a server with no input would end at once.
import type { Socket } from 'node:net'

process.stdin.on('end', () => process.exit()).resume()
// The pipe alone must not keep alive a server that failed to start.
;(process.stdin as Socket).unref?.()
