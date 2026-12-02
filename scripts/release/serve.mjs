// Serves the built app in the `dist` folder next to this file, on this computer only.
// Start it with `node serve.mjs`, or `node serve.mjs 4200` for another port.
// It has no packages to install and makes no request of its own.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBridge, isOwnHost } from './bridge.mjs'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 4173
const folder = join(dirname(fileURLToPath(import.meta.url)), 'dist')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

/**
 * The file inside `dist` for a request path, or `undefined` when the path is not valid or leaves the folder.
 * The raw path is checked before any URL parsing, because a parser reads `//host/...` and `/\\host` as another host and
 * folds `%2e%2e` away before the segments can be checked.
 */
function fileFor(rawUrl) {
  const raw = rawUrl.split(/[?#]/, 1)[0] ?? ''
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return undefined
  let rest
  try {
    rest = decodeURIComponent(raw.slice(1))
  } catch {
    return undefined
  }
  if (rest.startsWith('/') || rest.includes('\0') || rest.includes('\\')) return undefined
  if (rest.split('/').some((part) => part === '..' || part === '.')) return undefined
  const file = rest === '' || rest.endsWith('/') ? `${rest}index.html` : rest
  // A last guard: the resolved file must sit inside the build folder.
  return resolve(folder, file).startsWith(folder + sep) ? file : undefined
}

// One bridge per server run. It answers the page that this server serves, and nothing else (see bridge.mjs).
const bridge = createBridge()

const server = createServer(async (req, res) => {
  // A page of another host name that points to 127.0.0.1 (DNS rebinding) gets nothing, so it never reads the token in the page.
  if (!isOwnHost(req)) {
    res.writeHead(403).end('Forbidden')
    return
  }
  if (await bridge.handle(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end('Method not allowed')
    return
  }
  const file = fileFor(req.url ?? '/')
  if (!file) {
    res.writeHead(404).end('Not found')
    return
  }
  readFile(join(folder, file)).then(
    (body) => {
      const headers = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff' }
      // The page carries the token of the bridge, and it cannot be framed.
      if (file === 'index.html') {
        let page
        try {
          page = bridge.page(body.toString('utf8'))
        } catch {
          // A page that cannot take the token is not served: it would run with no bridge or with the wrong policy.
          res.writeHead(500).end('The page cannot be prepared.')
          return
        }
        res.writeHead(200, { ...headers, 'x-frame-options': 'DENY', 'cache-control': 'no-store' })
        res.end(req.method === 'HEAD' ? undefined : page)
        return
      }
      res.writeHead(200, headers)
      res.end(req.method === 'HEAD' ? undefined : body)
    },
    () => res.writeHead(404).end('Not found'),
  )
})

const requested = process.argv[2]
const port = requested === undefined ? DEFAULT_PORT : /^\d+$/.test(requested) ? Number(requested) : Number.NaN
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`"${requested}" is not a port. Use a number from 0 to 65535, for example: node serve.mjs 4200`)
  process.exit(1)
}

server.once('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE' ? `Port ${port} is in use. Try another one, for example: node serve.mjs ${port === 65535 ? 4200 : port + 1}` : error.message,
  )
  process.exit(1)
})
server.listen(port, HOST, () => {
  const { port: bound } = server.address()
  console.log(`Anatomy is running at http://${HOST}:${bound}`)
  console.log('Press Ctrl+C to stop.')
})
