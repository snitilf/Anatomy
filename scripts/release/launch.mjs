#!/usr/bin/env node
// The command `anatomy`: starts the local server when none runs, hands it the project folder with a launch ticket, and opens the browser.
// Plain Node, no packages. The decision is ADR 0011, and the guide for users is docs/command.md.
// An older Node must be able to read this file and say that it is too old, so the other files load later, in `main`.
import { spawn } from 'node:child_process'
import { lstatSync, realpathSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import * as nodePath from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 4173
const OLDEST_NODE = 24
/** The exit codes of a server that found its port in use, or that the system did not let open it. */
const PORT_IN_USE = 3
const PORT_BLOCKED = 4
/** The time that a new server has to answer. */
const START_LIMIT_MS = 5000
/** The time between the first answer of a server and its state file, and between the last of both, is far under this. */
const STATE_LIMIT_MS = 2000
const ANSWER_LIMIT_MS = 2000
/** An opener that still runs after this time has found a browser. `xdg-open` may stay until the browser ends. */
const OPENER_LIMIT_MS = 2000
const POLL_MS = 40
/** An old page is known by its title, which is near its start. */
const MAX_PAGE_CHARS = 65_536
const PAGE_TITLE = '<title>Anatomy</title>'

const here = nodePath.dirname(fileURLToPath(import.meta.url))

/** What the user types to run this copy. The cache of `npx` and the folder from the zip, `anatomy-<version>`, put no `anatomy` on the PATH. */
export function commandOf(folder, platform = process.platform) {
  if (/[\\/]_npx[\\/]/.test(folder)) return 'npx @snitilf/anatomy'
  const separator = platform === 'win32' ? '\\' : '/'
  return /[\\/]anatomy-\d[^\\/]*$/.test(folder) ? `node ${shellPath(`${folder}${separator}launch.mjs`, platform)}` : 'anatomy'
}
const ME = commandOf(here)

const BOARD_TOOL = ['validate', 'apply', 'fmt', 'feedback', 'outline', 'show', 'stale', 'schema', 'topic', 'id']
const GO = `Go to a project folder first: cd <project>, then run ${ME}.`
const CANNOT_START = `Anatomy could not start here. Run ${ME} in your own terminal.`
const NOT_RUNNING = 'Anatomy is not running.'

const HELP = `Usage: anatomy [--here] [--no-open]
       anatomy status
       anatomy stop

Run anatomy in your project folder. It opens the project in your browser.

  status      Say if Anatomy is running, and where its files are.
  stop, kill  Stop Anatomy.
  --here      Use the current folder, not a project folder above it.
  --no-open   Print the address and open no browser.
  --version   Print the version.
  --help      Print this text.`

/** An end with a message for the user and an exit code. */
class Stop extends Error {
  constructor(message, code = 1) {
    super(message)
    this.code = code
  }
}

/** A text as it may be printed: with no control character, and with none that turns the direction of a line. */
export const plain = (text) => text.replace(/[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu, '')

export function nodeProblem(version) {
  return Number(version.split('.')[0]) >= OLDEST_NODE ? undefined : `Anatomy needs Node.js ${OLDEST_NODE} or later. This is ${version}.`
}

/** A path for the line of a shell, as one word: quoted when it needs that, and never read as an option. */
function shellPath(text, platform) {
  const path = text.startsWith('-') ? `./${text}` : text
  const isWindows = platform === 'win32'
  const safe = isWindows ? /^[\p{L}\p{N}_.:/\\-]+$/u : /^[\p{L}\p{N}_.:/@%+=-]+$/u
  if (safe.test(path)) return path
  // A Windows path never holds a double quote.
  return isWindows ? `"${path}"` : `'${path.replaceAll("'", `'\\''`)}'`
}

export function readWords(given, isFolder, platform = process.platform) {
  const words = given.map((word) => (word === 'kill' ? 'stop' : word))
  const [first] = words
  if (BOARD_TOOL.includes(first)) return { problem: `"${first}" is a command of the board tool. Run: node .anatomy/anatomy.mjs ${first}` }
  const known = ['stop', 'status', '--here', '--no-open', '--help', '--version']
  const unknown = words.find((word) => !known.includes(word))
  if (unknown !== undefined) {
    const isOne = unknown !== '' && isFolder(unknown)
    return { problem: isOne ? `anatomy takes no folder. Go to the project folder first: cd ${shellPath(plain(unknown), platform)}, then run ${ME}.` : HELP }
  }
  if (words.includes('--help')) return { action: 'help' }
  if (words.includes('--version')) return { action: 'version' }
  if (first === 'stop' || first === 'status') return words.length === 1 ? { action: first } : { problem: HELP }
  if (words.includes('stop') || words.includes('status')) return { problem: HELP }
  return { action: 'start', here: words.includes('--here'), open: !words.includes('--no-open') }
}

/** The project of a folder, found the way git finds a repository. The walk never takes the home folder or the top of a disk. */
export function projectFolder(cwd, { here: exact, user, isFolder, exists, isMine, paths = nodePath }) {
  const isTop = (path) => paths.dirname(path) === path
  if (isTop(cwd) || cwd === user) {
    // With a board there, the user made that choice.
    if (exists(paths.join(cwd, '.anatomy', 'board.json'))) return { path: cwd }
    return { problem: isTop(cwd) ? `This is the top of the disk, not a project. ${GO}` : `This is your home folder, not a project. ${GO}` }
  }
  if (exact) return { path: cwd }
  const candidates = []
  for (let at = cwd; !isTop(at); at = paths.dirname(at)) if (at !== user) candidates.push(at)
  // A marker of another user, for example in a shared folder such as /tmp, must not choose the project of this user.
  const marked = (name, has) =>
    candidates.find((folder) => {
      const marker = paths.join(folder, name)
      return has(marker) && isMine(marker)
    })
  return { path: marked('.anatomy', isFolder) ?? marked('.git', exists) ?? cwd }
}

const isSsh = (env) => Boolean(env.SSH_CONNECTION || env.SSH_TTY)

export function mayOpen(env, platform) {
  if (isSsh(env) || env.CI) return false
  return platform === 'darwin' || platform === 'win32' || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
}

/** The address is digits, hex and fixed text, so no part of it means anything to `cmd`. */
export function openerFor(platform, address) {
  if (platform === 'darwin') return { command: 'open', args: [address] }
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '', address] }
  return { command: 'xdg-open', args: [address] }
}

export function serverSpawn(port, homeDir, env) {
  return {
    command: process.execPath,
    args: [nodePath.join(here, 'serve.mjs'), String(port), '--background'],
    // Not in the project, so the server does not hold that folder. It writes its errors to `server.log` itself.
    options: {
      cwd: homeDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: env.ANATOMY_HOME ? { ...env, ANATOMY_HOME: homeDir } : env,
    },
  }
}

/**
 * What answers on the port: `free`, or the instance and the status of the answer, or whether it is the page of an Anatomy that names no instance.
 * `headers` hold the stop key only when the caller knows the server.
 */
function ask(port, { method = 'GET', path = '/', headers = {}, limit = ANSWER_LIMIT_MS } = {}) {
  return new Promise((resolve) => {
    const end = (answer) => {
      clearTimeout(timer)
      resolve(answer)
      req.destroy()
    }
    const req = request({ host: HOST, port, method, path, headers: { host: `${HOST}:${port}`, ...headers }, agent: false }, (res) => {
      const instance = res.headers['x-anatomy-instance']
      if (typeof instance === 'string') return end({ instance, status: res.statusCode })
      let page = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        page += chunk
        if (page.includes(PAGE_TITLE)) end({ isOld: true })
        else if (page.length > MAX_PAGE_CHARS) end({})
      })
      res.once('close', () => end({}))
    })
    const timer = setTimeout(() => end({}), limit)
    // A sandbox may refuse the connection itself. The server then cannot listen, and that is what the user is told.
    req.on('error', (error) => end({ free: ['ECONNREFUSED', 'EPERM', 'EACCES'].includes(error.code), wasCutOff: error.code === 'ECONNRESET' }))
    req.end()
  })
}

/** The command of one run: the port, the app data folder, and the modules that load after the check of the Node version. */
async function setUp(env) {
  const [{ home, ensurePrivateFolder }, { ticketStore }, lifecycle] = await Promise.all([
    import('./home.mjs'),
    import('./tickets.mjs'),
    import('./lifecycle.mjs'),
  ])
  // For tests only. The port is fixed for users, because the browser keeps its store for one address.
  const port = /^\d{1,5}$/.test(env.ANATOMY_PORT ?? '') ? Number(env.ANATOMY_PORT) : DEFAULT_PORT
  const homeDir = home(env)
  return { env, port, homeDir, version: await lifecycle.versionIn(here), prepare: () => ensurePrivateFolder(homeDir), tickets: ticketStore(homeDir), lifecycle }
}

/** The server of the state file when it answers on our port. The instance is compared first, so no other program is taken for it. */
async function find({ port, homeDir, lifecycle }) {
  const answer = await ask(port)
  if (answer.instance === undefined) return answer
  const state = await lifecycle.readState(homeDir)
  return state?.port === port && state.instance === answer.instance ? { server: state } : answer
}

/** Asks a server that `find` just returned to stop. At its answer the port is free. */
async function askToStop({ port }, server) {
  const answer = await ask(port, { method: 'POST', path: '/__anatomy/stop', headers: { 'x-anatomy-stop': server.stopKey }, limit: START_LIMIT_MS })
  return answer.status === 204
}

/** Starts a server. `code` is set when it ends. */
function launch({ port, homeDir, env }) {
  const { command, args, options } = serverSpawn(port, homeDir, env)
  const child = spawn(command, args, options)
  const launched = { code: undefined }
  child.once('error', () => (launched.code ??= 1))
  child.once('exit', (code) => (launched.code ??= code ?? 1))
  child.unref()
  return launched
}

const portBlocked = ({ port }) =>
  `Port ${port} was blocked by the system, so Anatomy could not start. Run ${ME} in your own terminal, or allow local ports in your sandbox.`

const anotherAnatomy = ({ port }) =>
  `Another Anatomy is running on port ${port}. Stop it with Ctrl+C in its terminal, or close its tabs and wait 5 minutes. Then run ${ME} again.`

/** The program in a field listing of `lsof` that listens where Anatomy would, as name and number. */
function listenerIn(listing, port) {
  const listeners = new Map()
  let number
  let name
  for (const line of listing.split('\n')) {
    const value = line.slice(1)
    if (line[0] === 'p') number = value
    else if (line[0] === 'c') name = value
    else if (line[0] === 'n') listeners.set(value, `${plain(name)} (process ${number})`)
  }
  // One on our own address answers before one on every address.
  return listeners.get(`${HOST}:${port}`) ?? listeners.get(`*:${port}`)
}

/** Which program uses the port. `undefined` where there is no `lsof`, or it does not see the program, for example one of another user. */
function holderOf({ port, homeDir }) {
  // `-n` and `-P` keep `lsof` from looking a name up. It runs away from the project, for the same reason as the opener.
  const words = ['-nP', '+c', '0', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpcn']
  return new Promise((resolve) => {
    const child = spawn('lsof', words, { cwd: homeDir, stdio: ['ignore', 'pipe', 'ignore'], timeout: ANSWER_LIMIT_MS, windowsHide: true })
    let listing = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (listing += chunk))
    child.once('error', () => resolve(undefined))
    // Its code is not 0 also when it lists something, so only the listing counts.
    child.once('close', () => resolve(listenerIn(listing, port)))
  })
}

/** The end for a server that cannot be used. `undefined` while it may still be starting or stopping. */
async function verdict(run, found, waited) {
  const { port } = run
  if (found.free) return undefined
  if (found.isOld) return new Stop(`An older Anatomy is running on port ${port}. Stop it with Ctrl+C in its terminal, then run ${ME} again.`)
  // A server that ends cuts its connections off.
  if ((found.instance !== undefined || found.wasCutOff) && waited < STATE_LIMIT_MS) return undefined
  if (found.instance !== undefined) return new Stop(anotherAnatomy(run))
  return new Stop(`Port ${port} is in use by ${(await holderOf(run)) ?? 'another program'}. Stop that program, then run ${ME} again.`)
}

/** Makes sure that a server of this version runs on the port, and returns it. Another command may start, stop or replace one at the same time. */
async function ensureServer(run) {
  let since = Date.now()
  let child
  let replaced = false
  for (;;) {
    const found = await find(run)
    if (found.server) {
      if (found.server.version === run.version) return found.server
      if (!found.server.background) {
        throw new Stop(`Anatomy ${found.server.version} is running in a terminal. Stop it there with Ctrl+C, then run ${ME} again.`)
      }
      // Once only, so two commands of two versions do not stop the server of each other for ever.
      if (replaced || Date.now() - since > START_LIMIT_MS) throw new Stop(anotherAnatomy(run))
      if (await askToStop(run, found.server)) {
        replaced = true
        since = Date.now()
        // A server that this command started, and that the old one replaced, has ended.
        child = undefined
      } else {
        // It may be stopping already, for another command, so the next look decides.
        await delay(POLL_MS)
      }
      continue
    }
    const waited = Date.now() - since
    const end = await verdict(run, found, waited)
    if (end) throw end
    if (found.free) {
      if (child?.code === PORT_BLOCKED) throw new Stop(portBlocked(run))
      // A server that found the port in use lost to another one. When that one is gone by now, this one starts again.
      if (child !== undefined && child.code !== undefined && child.code !== PORT_IN_USE) throw new Stop(CANNOT_START)
      if (child !== undefined && waited > START_LIMIT_MS) throw new Stop(CANNOT_START)
      // The time to stop an old server is not taken from the time to start a new one.
      if (child === undefined) since = Date.now()
      if (child === undefined || child.code !== undefined) child = launch(run)
    }
    await delay(POLL_MS)
  }
}

/** Opens the browser. `false` when there is no opener, or when it fails. */
function openBrowser(run, address) {
  const { command, args } = openerFor(process.platform, address)
  return new Promise((resolve) => {
    // Not in the project: Windows looks for a program in the current folder first, and a PATH may name it too.
    const child = spawn(command, args, { cwd: run.homeDir, detached: true, stdio: 'ignore', windowsHide: true, env: run.env })
    const timer = setTimeout(() => resolve(true), OPENER_LIMIT_MS)
    const end = (opened) => {
      clearTimeout(timer)
      resolve(opened)
    }
    child.once('error', () => end(false))
    child.once('exit', (code) => end(code === 0))
    child.unref()
  })
}

const isFolder = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false
const exists = (path) => statSync(path, { throwIfNoEntry: false }) !== undefined
/** The owner of a link is who made it, so what it points to does not count. Windows has no user ids. */
const isMine = (path) => process.getuid === undefined || lstatSync(path).uid === process.getuid()

/** A question about a path that cannot be answered, for example under a file or in a closed folder, has the answer no. */
const orNo = (question) => (path) => {
  try {
    return question(path)
  } catch {
    return false
  }
}

function real(path) {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

async function start(run, { here: exact, open }) {
  let cwd
  try {
    cwd = real(process.cwd())
  } catch {
    // The folder was deleted.
    throw new Stop(CANNOT_START)
  }
  const look = { isFolder: orNo(isFolder), exists: orNo(exists) }
  const found = projectFolder(cwd, { here: exact, user: real(homedir()), isMine: orNo(isMine), ...look })
  if (found.problem) throw new Stop(found.problem, 2)
  const { path } = found
  if (path !== cwd) console.log(`Using the project folder ${plain(path)}.`)

  let server
  let ticket
  try {
    await run.prepare()
    server = await ensureServer(run)
    ticket = await run.tickets.issue(path)
  } catch (error) {
    if (error instanceof Stop) throw error
    throw new Stop(CANNOT_START)
  }

  const name = plain(nodePath.basename(path) || path)
  const hasBoard = look.exists(nodePath.join(path, '.anatomy', 'board.json'))
  const address = `http://${HOST}:${run.port}/#open=${ticket}`
  const opened = open && mayOpen(run.env, process.platform) && (await openBrowser(run, address))
  if (!opened) {
    console.log(`Anatomy is running. Open this address within 5 minutes:\n${address}`)
    if (isSsh(run.env)) console.log(`On your own computer, forward the port first: ssh -L ${run.port}:${HOST}:${run.port} <this host>`)
  }
  if (!hasBoard) console.log(`${name} has no board yet. In the browser, click Copy prompt and give the prompt to your agent.`)
  else if (opened) console.log(`Anatomy opened ${name} in your browser.`)
  // A server in a terminal stays until Ctrl+C.
  if (server.background) console.log(`It stops about 5 minutes after you close its tabs, or run ${ME} stop.`)
}

const runningAt = ({ port }) => `Anatomy is running at http://${HOST}:${port}.`

async function status(run) {
  const { server } = await find(run)
  console.log(server ? `${runningAt(run)}\nIts files are in ${plain(run.homeDir)}.` : NOT_RUNNING)
}

async function stop(run) {
  const { server } = await find(run)
  if (!server) {
    console.log(NOT_RUNNING)
    return
  }
  if (!server.background) throw new Stop('Anatomy is running in a terminal. Stop it there with Ctrl+C.')
  // It may have stopped by itself, or for another command, in this moment.
  if (!(await askToStop(run, server)) && (await find(run)).server) throw new Stop(runningAt(run))
  console.log('Anatomy stopped.')
}

async function main(words, env) {
  const problem = nodeProblem(process.versions.node)
  if (problem) throw new Stop(problem)
  const read = readWords(words, orNo(isFolder))
  if (read.problem) throw new Stop(read.problem, 2)
  if (read.action === 'help') {
    console.log(HELP)
    return
  }
  const run = await setUp(env)
  if (read.action === 'version') console.log(run.version)
  else if (read.action === 'status') await status(run)
  else if (read.action === 'stop') await stop(run)
  else await start(run, read)
}

/** npm puts a link to this file on the PATH, so the real paths are compared. */
if (process.argv[1] !== undefined && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  try {
    await main(process.argv.slice(2), process.env)
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    console.error(error.message)
    process.exitCode = error.code
  }
}
