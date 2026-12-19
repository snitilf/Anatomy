// Serves the built app in the `dist` folder next to this file, on this computer only.
// Start it with `node serve.mjs`, or `node serve.mjs 4200` for another port.
// It has no packages to install and makes no request of its own.
// With `--background` it stops when it is idle and when the command asks it to (ADR 0011).
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBridge, isOwnHost } from './bridge.mjs'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 4173
const STOP_PATH = '/__anatomy/stop'
/** The exit codes that tell a launcher that the port is in use, or that the system does not let the server open it. */
const PORT_IN_USE = 3
const PORT_BLOCKED = 4
/** The longest time that a server which stops waits for the requests that run. */
const STOP_LIMIT_MS = 3000
const here = dirname(fileURLToPath(import.meta.url))
const folder = join(here, 'dist')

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

const background = process.argv.includes('--background')
const instance = randomBytes(16).toString('hex')
const stopKey = randomBytes(16).toString('hex')
/** Where `fail` writes besides the terminal, once there is a place. A background server has no terminal. */
let log
const app = await appData()
// One bridge per server run. It answers the page that this server serves, and nothing else (see bridge.mjs).
const bridge = createBridge({ tickets: app?.tickets, copies: app?.copies })
/** Counts the time with no request. Only a server that the command started in the background stops by itself. */
let idle
/** The bridge requests that run. One of them may be a save that still writes after its client is gone, so a connection is no measure of it. */
const jobs = new Set()
/** Set once the server stops. */
let stopping

/**
 * The app data folder, with the launch tickets, the safety copies and the state file of this server.
 * A server in a terminal also runs without it: in a folder that holds only this file and the bridge, and when the folder cannot be made.
 */
async function appData() {
  if (!existsSync(join(here, 'lifecycle.mjs'))) {
    if (background) fail('The files for a background server are missing.')
    return undefined
  }
  const [{ home, ensurePrivateFolder }, { ticketStore }, { copyStore }, lifecycle] = await Promise.all([
    import('./home.mjs'),
    import('./tickets.mjs'),
    import('./copies.mjs'),
    import('./lifecycle.mjs'),
  ])
  const dir = home()
  try {
    await ensurePrivateFolder(dir)
  } catch (error) {
    if (background) fail(error.message)
    return undefined
  }
  if (background) {
    log = (text) => lifecycle.logError(dir, text)
    process.on('uncaughtExceptionMonitor', (error) => log(error?.stack ?? String(error)))
  }
  const copies = copyStore(dir, { log: (text) => lifecycle.logError(dir, text) })
  return { dir, tickets: ticketStore(dir), copies, ...lifecycle }
}

function fail(message, code = 1) {
  log?.(message)
  console.error(message)
  process.exit(code)
}

/** Answers the request that stops a background server. Anything else on its path is refused. */
async function answerStop(req, res) {
  req.resume()
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' }).end('Method not allowed')
  } else if (!app?.mayStop(req, stopKey)) {
    res.writeHead(403).end('Forbidden')
  } else if (!background) {
    // Someone works with a server in a terminal. It stops there.
    res.writeHead(409).end('This server runs in a terminal.')
  } else {
    // At the answer the state is gone and the port is free, so a new server can start at once.
    await stop()
    res.writeHead(204, { connection: 'close' }).end()
  }
}

/** Takes no new request, lets the ones that run finish, up to the time limit, and ends the process. */
function stop() {
  stopping ??= end()
  return stopping
}

async function end() {
  idle?.end()
  await app.clearState(app.dir, instance)
  server.close(() => void Promise.allSettled(jobs).then(() => process.exit(0)))
  setTimeout(() => process.exit(0), STOP_LIMIT_MS)
}

/** Lets the bridge answer, and holds the end of the server until it is done. */
async function answerBridge(req, res) {
  const job = bridge.handle(req, res)
  jobs.add(job)
  try {
    return await job
  } finally {
    jobs.delete(job)
  }
}

const server = createServer(async (req, res) => {
  // It tells a launcher that this is the server of the state file. It is not a secret.
  res.setHeader('x-anatomy-instance', instance)
  // While the server stops, a connection that finished its request must not hold it.
  res.once('close', () => stopping && setImmediate(() => server.closeIdleConnections()))
  // A page of another host name that points to 127.0.0.1 (DNS rebinding) gets nothing, so it never reads the token in the page.
  if (!isOwnHost(req)) {
    res.writeHead(403).end('Forbidden')
    return
  }
  idle?.seen()
  if ((req.url ?? '').split('?', 1)[0] === STOP_PATH) {
    await answerStop(req, res)
    return
  }
  if (await answerBridge(req, res)) return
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

const requested = process.argv.slice(2).find((word) => word !== '--background')
const port = requested === undefined ? DEFAULT_PORT : /^\d+$/.test(requested) ? Number(requested) : Number.NaN
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  fail(`"${requested}" is not a port. Use a number from 0 to 65535, for example: node serve.mjs 4200`)
}

server.once('error', (error) => {
  // A sandbox refuses with EPERM, and a port that the system keeps for itself with EACCES.
  if (error.code !== 'EADDRINUSE') fail(error.message, ['EPERM', 'EACCES'].includes(error.code) ? PORT_BLOCKED : 1)
  fail(`Port ${port} is in use. Try another one, for example: node serve.mjs ${port === 65535 ? 4200 : port + 1}`, PORT_IN_USE)
})

/** Writes the state file, so a launcher finds this server. */
async function record(bound) {
  const known = await app.readState(app.dir)
  // The command looks for one server. A server in a terminal on another port does not take its place.
  if (!background && bound !== DEFAULT_PORT && known && known.port !== bound) return
  const version = await app.versionIn(here)
  await app.writeState(app.dir, { port: bound, instance, pid: process.pid, version, stopKey, background, startedAt: new Date().toISOString() })
}

server.listen(port, HOST, async () => {
  const { port: bound } = server.address()
  if (app) {
    // Old files that cannot be removed are no reason not to run.
    await Promise.allSettled([app.tickets.sweep(), app.sweepState(app.dir)])
    try {
      await record(bound)
    } catch (error) {
      if (background) fail(error.message)
    }
    for (const signal of ['SIGINT', 'SIGTERM']) {
      if (background) {
        // A system that shuts down sends a signal, and a save that runs must not be lost.
        process.on(signal, () => void stop())
        continue
      }
      // In a terminal the state goes first, and then the signal ends the process as it did before.
      process.once(signal, async () => {
        await app.clearState(app.dir, instance)
        process.kill(process.pid, signal)
      })
    }
    if (background)
      idle = app.watchIdle(
        () => void stop(),
        () => jobs.size > 0,
      )
  }
  console.log(`Anatomy is running at http://${HOST}:${bound}`)
  if (!background) console.log('Press Ctrl+C to stop.')
})
