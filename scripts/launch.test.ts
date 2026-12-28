import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, parse, posix, win32 } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { commandOf, mayOpen, nodeProblem, openerFor, plain, projectFolder, readWords, serverSpawn } from './release/launch.mjs'
import { readState, writeState, type ServerState } from './release/lifecycle.mjs'
import { ticketStore } from './release/tickets.mjs'

// The command `anatomy`. Every run here has a temporary `ANATOMY_HOME` and a free port, and opens no real browser.

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'anatomy-launch-')))
let counter = 0
/** A path in the scratch folder that does not exist yet. */
const fresh = (name: string) => join(scratch, `${name}-${counter++}`)
const HOME_REFUSED = 'This is your home folder, not a project. Go to a project folder first: cd <project>, then run anatomy.'
const ROOT_REFUSED = 'This is the top of the disk, not a project. Go to a project folder first: cd <project>, then run anatomy.'
const CANNOT_START = 'Anatomy could not start here. Run anatomy in your own terminal.'
const BLOCKED = 'Port 1 was blocked by the system, so Anatomy could not start. Run anatomy in your own terminal, or allow local ports in your sandbox.'
/** A command that is a shell script can stand in for the opener only here. */
const posixOnly = process.platform !== 'win32'
/** A folder for the PATH with one program that runs a script. */
function program(name: string, script: string) {
  const bin = fresh('bin')
  mkdirSync(bin)
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`)
  chmodSync(join(bin, name), 0o755)
  return bin
}

describe('the Node version', () => {
  it('is checked against 24', () => {
    expect(nodeProblem('24.0.0')).toBeUndefined()
    expect(nodeProblem('26.5.0')).toBeUndefined()
    expect(nodeProblem('22.11.0')).toBe('Anatomy needs Node.js 24 or later. This is 22.11.0.')
    expect(nodeProblem('9.0.0')).toBe('Anatomy needs Node.js 24 or later. This is 9.0.0.')
  })

  it('is checked before any other file of Anatomy loads', () => {
    const source = readFileSync('scripts/release/launch.mjs', 'utf8')
    expect(source.startsWith('#!/usr/bin/env node\n')).toBe(true)
    for (const [, from = ''] of source.matchAll(/^(?:import|export) .*from '([^']+)'$/gm)) expect(from).toMatch(/^node:/)
  })
})

describe('the command that the messages name', () => {
  it('is npx for a copy in the cache of npx, which puts no anatomy on the PATH', () => {
    expect(commandOf('/Users/ada/.npm/_npx/515228b7c8d004a2/node_modules/@snitilf/anatomy')).toBe('npx @snitilf/anatomy')
    expect(commandOf('C:\\Users\\ada\\AppData\\Local\\npm-cache\\_npx\\515228b7c8d004a2\\node_modules\\@snitilf\\anatomy')).toBe('npx @snitilf/anatomy')
  })

  it('is anatomy for an installed copy', () => {
    expect(commandOf('/usr/local/lib/node_modules/@snitilf/anatomy')).toBe('anatomy')
  })

  it('is the start file for the folder from the zip, which puts no command on the PATH', () => {
    expect(commandOf('/Users/ada/Downloads/anatomy-0.4.0', 'darwin')).toBe('node /Users/ada/Downloads/anatomy-0.4.0/launch.mjs')
    expect(commandOf('/Users/ada/My files/anatomy-0.4.0 2', 'darwin')).toBe("node '/Users/ada/My files/anatomy-0.4.0 2/launch.mjs'")
    expect(commandOf('C:\\Users\\ada\\My files\\anatomy-0.4.0', 'win32')).toBe('node "C:\\Users\\ada\\My files\\anatomy-0.4.0\\launch.mjs"')
  })
})

describe('the words after anatomy', () => {
  const read = (...words: string[]) => readWords(words, (word: string) => ['src', '../other', '.', 'Läden/店', 'show', 'a\u001b[31mb'].includes(word), 'linux')

  it('start the app, with two options', () => {
    expect(read()).toEqual({ action: 'start', here: false, open: true })
    expect(read('--here')).toEqual({ action: 'start', here: true, open: true })
    expect(read('--no-open')).toEqual({ action: 'start', here: false, open: false })
    expect(read('--no-open', '--here')).toEqual({ action: 'start', here: true, open: false })
  })

  it('are one of the other commands', () => {
    for (const action of ['stop', 'status']) expect(read(action)).toEqual({ action })
    expect(read('kill')).toEqual({ action: 'stop' })
    expect(read('--help')).toEqual({ action: 'help' })
    expect(read('--version')).toEqual({ action: 'version' })
    expect(read('--here', '--help')).toEqual({ action: 'help' })
  })

  it('are never a folder', () => {
    for (const word of ['src', '../other', '.', 'Läden/店'])
      expect(read(word)).toEqual({ problem: `anatomy takes no folder. Go to the project folder first: cd ${word}, then run anatomy.` })
    expect(read('--here', 'src')).toEqual({ problem: 'anatomy takes no folder. Go to the project folder first: cd src, then run anatomy.' })
    expect(read('a\u001b[31mb')).toEqual({ problem: "anatomy takes no folder. Go to the project folder first: cd 'a[31mb', then run anatomy." })
  })

  it.each([
    ['two words', `'two words'`, '"two words"'],
    ['a&b', `'a&b'`, '"a&b"'],
    ['$HOME', `'$HOME'`, '"$HOME"'],
    ['~old', `'~old'`, '"~old"'],
    [`it's`, `'it'\\''s'`, `"it's"`],
    ['-x', './-x', './-x'],
    ['-x y', `'./-x y'`, '"./-x y"'],
    ['src\\api', `'src\\api'`, 'src\\api'],
    ['\u001b', `''`, '""'],
  ])('suggest a path that a shell reads as one folder: %j', (word, posixWord, windowsWord) => {
    const hint = (path: string) => ({ problem: `anatomy takes no folder. Go to the project folder first: cd ${path}, then run anatomy.` })
    expect(readWords([word], () => true, 'darwin')).toEqual(hint(posixWord))
    expect(readWords([word], () => true, 'linux')).toEqual(hint(posixWord))
    expect(readWords([word], () => true, 'win32')).toEqual(hint(windowsWord))
  })

  it('name the board tool when the first one is its command, also when a folder has that name', () => {
    for (const word of ['validate', 'apply', 'fmt', 'feedback', 'outline', 'show', 'stale', 'schema', 'topic', 'id'])
      expect(read(word, 'x', '--json')).toEqual({ problem: `"${word}" is a command of the board tool. Run: node .anatomy/anatomy.mjs ${word}` })
  })

  it('are answered with the help otherwise', () => {
    for (const words of [
      ['begin'],
      ['--port', '5000'],
      [''],
      ['stop', 'now'],
      ['stop', '--here'],
      ['kill', 'now'],
      ['kill', 'stop'],
      ['status', 'stop'],
      ['--Here'],
      ['constructor'],
      ['__proto__'],
    ])
      expect(read(...words), words.join(' ')).toEqual({ problem: expect.stringMatching(/^Usage: anatomy/) })
  })
})

describe('the project folder', () => {
  /** A tree by the paths of its folders and files. Every folder above an entry exists too. */
  function tree(folders: string[], files: string[] = []) {
    const all = new Set<string>()
    for (const entry of [...folders, ...files.map(posix.dirname)]) for (let at = entry; ; at = posix.dirname(at)) if (all.has(at) || all.add(at).has('/')) break
    return { isFolder: (path: string) => all.has(path), exists: (path: string) => all.has(path) || files.includes(path) }
  }
  const find = (cwd: string, look: ReturnType<typeof tree>, here = false, isMine: (marker: string) => boolean = () => true) =>
    projectFolder(cwd, { ...look, here, isMine, user: '/home/ada', paths: posix })

  it('is the first folder above with a .anatomy folder, also above a git repository', () => {
    const look = tree(['/home/ada/shop/.anatomy', '/home/ada/shop/.git', '/home/ada/shop/packages/api/src', '/home/ada/shop/packages/api/.git'])
    for (const cwd of ['/home/ada/shop', '/home/ada/shop/packages', '/home/ada/shop/packages/api/src'])
      expect(find(cwd, look)).toEqual({ path: '/home/ada/shop' })
  })

  it('is the nearest of two folders with .anatomy', () => {
    const look = tree(['/home/ada/shop/.anatomy', '/home/ada/shop/api/.anatomy', '/home/ada/shop/api/src'])
    expect(find('/home/ada/shop/api/src', look)).toEqual({ path: '/home/ada/shop/api' })
  })

  it('is not a folder that holds a file with the name .anatomy', () => {
    expect(find('/home/ada/shop/src', tree(['/home/ada/shop/src', '/home/ada/shop/.git'], ['/home/ada/shop/src/.anatomy']))).toEqual({ path: '/home/ada/shop' })
  })

  it('is the top of the git work tree when no folder has .anatomy, also in a worktree, where .git is a file', () => {
    const look = tree(['/home/ada/shop/.git', '/home/ada/shop/src/deep', '/home/ada/shop/trees/fix/src'], ['/home/ada/shop/trees/fix/.git'])
    expect(find('/home/ada/shop/src/deep', look)).toEqual({ path: '/home/ada/shop' })
    expect(find('/home/ada/shop/trees/fix/src', look)).toEqual({ path: '/home/ada/shop/trees/fix' })
  })

  it('is the current folder when there is neither', () => {
    expect(find('/home/ada/notes/ideas', tree(['/home/ada/notes/ideas']))).toEqual({ path: '/home/ada/notes/ideas' })
  })

  it('is the current folder with --here', () => {
    const look = tree(['/home/ada/shop/.anatomy', '/home/ada/shop/.git', '/home/ada/shop/api'])
    expect(find('/home/ada/shop/api', look, true)).toEqual({ path: '/home/ada/shop/api' })
  })

  it('is never the home folder or the top of the disk because of a walk', () => {
    const look = tree(
      ['/.anatomy', '/.git', '/home/ada/.anatomy', '/home/ada/.git', '/home/ada/notes', '/data'],
      ['/home/ada/.anatomy/board.json', '/.anatomy/board.json'],
    )
    expect(find('/home/ada/notes', look)).toEqual({ path: '/home/ada/notes' })
    expect(find('/data', look)).toEqual({ path: '/data' })
  })

  it('is never named by a .anatomy or a .git of another user, and the walk goes on above it', () => {
    const look = tree(['/tmp/.anatomy', '/tmp/.git', '/tmp/mine/work'])
    expect(find('/tmp/mine/work', look)).toEqual({ path: '/tmp' })
    expect(find('/tmp/mine/work', look, false, () => false)).toEqual({ path: '/tmp/mine/work' })
    expect(find('/tmp/mine/work', look, false, (marker) => marker === '/tmp/.git')).toEqual({ path: '/tmp' })
    expect(find('/tmp/mine/work', look, false, (marker) => marker === '/tmp/.anatomy')).toEqual({ path: '/tmp' })
    // The marker counts, and not the folder that holds it.
    expect(find('/tmp/mine/work', look, false, (path) => path === '/tmp')).toEqual({ path: '/tmp/mine/work' })
    const nested = tree(['/data/shop/.anatomy', '/data/shop/api/.anatomy', '/data/shop/api/src'])
    expect(find('/data/shop/api/src', nested, false, (marker) => marker === '/data/shop/.anatomy')).toEqual({ path: '/data/shop' })
  })

  it('is refused in the home folder and at the top of the disk, with and without --here, unless a board is there', () => {
    for (const here of [false, true]) {
      const empty = tree(['/home/ada/.anatomy', '/home/ada/.git', '/home/.anatomy', '/.anatomy'])
      expect(find('/home/ada', empty, here)).toEqual({ problem: HOME_REFUSED })
      expect(find('/', empty, here)).toEqual({ problem: ROOT_REFUSED })
      const chosen = tree(['/home/ada'], ['/home/ada/.anatomy/board.json', '/.anatomy/board.json'])
      expect(find('/home/ada', chosen, here)).toEqual({ path: '/home/ada' })
      expect(find('/', chosen, here)).toEqual({ path: '/' })
    }
  })

  it('ends at the top of a Windows drive', () => {
    const folders = ['C:\\work\\shop\\.git']
    const look = {
      isFolder: (path: string) => folders.includes(path),
      exists: (path: string) => folders.includes(path),
      user: 'C:\\Users\\ada',
      paths: win32,
      here: false,
      isMine: () => true,
    }
    expect(projectFolder('C:\\work\\shop\\src', look)).toEqual({ path: 'C:\\work\\shop' })
    expect(projectFolder('D:\\notes', look)).toEqual({ path: 'D:\\notes' })
    expect(projectFolder('D:\\', look)).toEqual({ problem: ROOT_REFUSED })
    expect(projectFolder('C:\\Users\\ada', look)).toEqual({ problem: HOME_REFUSED })
  })
})

describe('text that is printed', () => {
  it('holds no control character and no character that turns the direction of the text', () => {
    expect(plain('sh\u001b[2Jop\r\n\u0007\u0000\u007f\u009b1m')).toBe('sh[2Jop1m')
    expect(plain('a\u202eb\u2066c\u2028d\u200fe')).toBe('abcde')
    expect(plain('Café 店 👩‍💻 my project')).toBe('Café 店 👩‍💻 my project')
  })
})

describe('the browser', () => {
  const linux = { DISPLAY: ':0' }

  it('opens where there is one', () => {
    expect(mayOpen({}, 'darwin')).toBe(true)
    expect(mayOpen({}, 'win32')).toBe(true)
    expect(mayOpen(linux, 'linux')).toBe(true)
    expect(mayOpen({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux')).toBe(true)
  })

  it('does not open over ssh, in CI, and on Linux with no display', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const)
      for (const name of ['SSH_CONNECTION', 'SSH_TTY', 'CI']) expect(mayOpen({ ...linux, [name]: '1' }, platform), `${platform} ${name}`).toBe(false)
    expect(mayOpen({}, 'linux')).toBe(false)
    expect(mayOpen({ DISPLAY: '', WAYLAND_DISPLAY: '' }, 'freebsd')).toBe(false)
  })

  it('opens with a list of arguments on every platform, and never through a shell string', () => {
    const address = `http://127.0.0.1:4173/#open=${'a'.repeat(32)}`
    expect(openerFor('darwin', address)).toEqual({ command: 'open', args: [address] })
    expect(openerFor('win32', address)).toEqual({ command: 'cmd', args: ['/c', 'start', '', address] })
    expect(openerFor('linux', address)).toEqual({ command: 'xdg-open', args: [address] })
    expect(openerFor('freebsd', address)).toEqual({ command: 'xdg-open', args: [address] })
    expect(readFileSync('scripts/release/launch.mjs', 'utf8')).not.toMatch(/shell:|exec\(|execSync|execFile/)
  })
})

describe('the start of the server', () => {
  it('runs this Node on the server beside the command, away from the project, with no terminal and no window', () => {
    const { command, args, options } = serverSpawn(4173, scratch, { PATH: '/bin' })
    expect(command).toBe(process.execPath)
    expect(args).toEqual([join(process.cwd(), 'scripts/release/serve.mjs'), '4173', '--background'])
    // The server writes its own errors to `server.log`, so nothing else is sent there.
    expect(options).toEqual({ cwd: scratch, detached: true, stdio: 'ignore', windowsHide: true, env: { PATH: '/bin' } })
  })

  it('names the same app data folder when that came from a relative path', () => {
    expect(serverSpawn(4173, scratch, { ANATOMY_HOME: 'data' }).options.env).toEqual({ ANATOMY_HOME: scratch })
  })
})

const RELEASE = ['launch.mjs', 'serve.mjs', 'bridge.mjs', 'home.mjs', 'tickets.mjs', 'lifecycle.mjs', 'copies.mjs']
const PAGE =
  '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="connect-src &#39;none&#39;"><title>Anatomy</title></head><body></body></html>'

/** The folder of a release with a given version. */
function stage(version = '9.9.9') {
  const folder = fresh('app')
  mkdirSync(join(folder, 'dist'), { recursive: true })
  writeFileSync(join(folder, 'dist', 'index.html'), PAGE)
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ version, type: 'module' }))
  for (const file of RELEASE) cpSync(join('scripts/release', file), join(folder, file))
  return folder
}

function project(name = 'shop', board = true) {
  const folder = join(fresh('work'), name)
  mkdirSync(board ? join(folder, '.anatomy') : folder, { recursive: true })
  if (board) writeFileSync(join(folder, '.anatomy', 'board.json'), '{}')
  return folder
}

const given = new Set<number>()
/** A free port that no other test of this file got. */
async function freePort(): Promise<number> {
  const port = await new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      server.close(() => resolve(address.port))
    })
  })
  if (given.has(port)) return freePort()
  given.add(port)
  return port
}

/** An install, an app data folder and a port of their own. */
async function setup(version?: string) {
  return { app: stage(version), home: fresh('home'), port: await freePort() }
}
type Setup = Awaited<ReturnType<typeof setup>>

/** The environment of a desktop on every platform, so the choice does not depend on where the tests run. */
function environment({ home, port }: Setup, extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, ANATOMY_HOME: home, ANATOMY_PORT: String(port), DISPLAY: ':0', ...extra }
  for (const name of ['CI', 'SSH_CONNECTION', 'SSH_TTY', 'WAYLAND_DISPLAY']) if (!(name in extra)) delete env[name]
  return env
}

/** Every server that a run may have left, stopped at the end whatever happened. */
const setups: Setup[] = []
afterAll(async () => {
  for (const { home } of setups) {
    const state = await readState(home)
    if (state?.background && state.pid !== process.pid) process.kill(state.pid, 'SIGKILL')
  }
  rmSync(scratch, { recursive: true, force: true })
})

interface Run {
  code: number | null
  out: string
  err: string
}

function anatomy(where: Setup, cwd: string, words: string[], extra: Record<string, string> = {}, node: string[] = []): Promise<Run> {
  setups.push(where)
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...node, join(where.app, 'launch.mjs'), ...words], {
      cwd,
      env: environment(where, extra),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let [out, err] = ['', '']
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()))
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, out, err }))
  })
}

/** A start that prints the address, with the ticket taken from it. */
async function start(where: Setup, cwd: string, words: string[] = []) {
  const run = await anatomy(where, cwd, ['--no-open', ...words])
  const ticket = /#open=([0-9a-f]{32})\n/.exec(run.out)?.[1] ?? `no ticket in ${run.out}${run.err}`
  return { ...run, ticket }
}

const STOPS = 'It stops about 5 minutes after you close its tabs, or run anatomy stop.\n'
const address = (port: number, ticket: string) => `Anatomy is running. Open this address within 5 minutes:\nhttp://127.0.0.1:${port}/#open=${ticket}\n`
/** All that a start prints for a project with a board and a server in the background. */
const printed = (port: number, ticket: string) => `${address(port, ticket)}${STOPS}`

function instanceAt(port: number) {
  return new Promise<unknown>((resolve) => {
    request({ host: '127.0.0.1', port, agent: false }, (res) => {
      res.resume()
      res.once('end', () => resolve(res.headers['x-anatomy-instance']))
    })
      .once('error', () => resolve(undefined))
      .end()
  })
}

describe('anatomy', () => {
  it('starts one server, prints a ticket for the project, says where it runs, and stops it', async () => {
    const where = await setup()
    const folder = project('Ünser Laden 店')
    const run = await start(where, folder)
    expect(run).toEqual({ code: 0, out: printed(where.port, run.ticket), err: '', ticket: expect.stringMatching(/^[0-9a-f]{32}$/) })

    const state = await readState(where.home)
    expect(state).toMatchObject({ port: where.port, background: true, version: '9.9.9' })
    expect(await instanceAt(where.port)).toBe(state?.instance)
    expect(await ticketStore(where.home).claim(run.ticket)).toBe(folder)

    expect(await anatomy(where, folder, ['status'])).toEqual({
      code: 0,
      out: `Anatomy is running at http://127.0.0.1:${where.port}.\nIts files are in ${where.home}.\n`,
      err: '',
    })
    expect(await anatomy(where, folder, ['stop'])).toEqual({ code: 0, out: 'Anatomy stopped.\n', err: '' })
    expect(await instanceAt(where.port)).toBeUndefined()
    expect(await readState(where.home)).toBeUndefined()
    for (const word of ['stop', 'status']) expect(await anatomy(where, folder, [word])).toEqual({ code: 0, out: 'Anatomy is not running.\n', err: '' })
    // It wrote nothing into the project.
    expect(readdirSync(join(folder, '.anatomy'))).toEqual(['board.json'])
  })

  it('stops with kill as with stop', async () => {
    const where = await setup()
    await start(where, project())
    expect(await anatomy(where, scratch, ['kill'])).toEqual({ code: 0, out: 'Anatomy stopped.\n', err: '' })
    for (const word of ['status', 'kill']) expect(await anatomy(where, scratch, [word])).toEqual({ code: 0, out: 'Anatomy is not running.\n', err: '' })
  })

  it('uses the server that runs, for another project too', async () => {
    const where = await setup()
    const [one, two] = [project('one'), project('two')]
    await start(where, one)
    const { instance } = (await readState(where.home)) as ServerState
    const second = await start(where, two)
    expect(await instanceAt(where.port)).toBe(instance)
    expect(await ticketStore(where.home).claim(second.ticket)).toBe(two)
    await anatomy(where, one, ['stop'])
  })

  it('names the project folder above the current one, and takes the current one with --here', async () => {
    const where = await setup()
    const folder = project()
    const below = join(folder, 'src', 'api')
    mkdirSync(below, { recursive: true })
    const above = await start(where, below)
    expect(above.out).toBe(`Using the project folder ${folder}.\n${printed(where.port, above.ticket)}`)
    expect(await ticketStore(where.home).claim(above.ticket)).toBe(folder)
    const exact = await start(where, below, ['--here'])
    expect(exact.out).toBe(
      `${address(where.port, exact.ticket)}api has no board yet. In the browser, click Copy prompt and give the prompt to your agent.\n${STOPS}`,
    )
    expect(await ticketStore(where.home).claim(exact.ticket)).toBe(below)
    await anatomy(where, folder, ['stop'])
  })

  it.runIf(posixOnly)('skips a .anatomy and a .git of another user, and still sees the board of the current folder', async () => {
    const where = await setup()
    const folder = project()
    const below = join(folder, 'src')
    mkdirSync(below, { recursive: true })
    mkdirSync(join(folder, '.git'))
    // The app data folder must stay the one of this user, so only the question about the project gets another answer.
    const asAnotherUser = join(where.app, 'another-user.mjs')
    writeFileSync(
      asAnotherUser,
      `const real = process.getuid()
       process.getuid = () => (new Error().stack.includes('isMine') ? real + 1 : real)`,
    )
    const run = await anatomy(where, below, ['--no-open'], {}, ['--import', asAnotherUser])
    expect(run).toMatchObject({ code: 0, err: '' })
    expect(run.out).toMatch(/^Anatomy is running\./)
    expect(run.out).toMatch(/\nsrc has no board yet\./)
    const own = await anatomy(where, folder, ['--no-open'], {}, ['--import', asAnotherUser])
    // The board of the current folder is seen, so no line says that there is none.
    expect(own.out).toMatch(new RegExp(`^Anatomy is running\\.[^]*[0-9a-f]{32}\\n${STOPS}$`))
    await anatomy(where, folder, ['stop'])
  })

  it.runIf(posixOnly)('looks at the owner of a link, and not of what it points to', async () => {
    const where = await setup()
    const folder = project('shop', false)
    mkdirSync(join(folder, 'src'))
    // The top of the disk belongs to another user.
    symlinkSync('/', join(folder, '.anatomy'))
    const run = await anatomy(where, join(folder, 'src'), ['--no-open'])
    expect(run.out).toMatch(`Using the project folder ${folder}.`)
    await anatomy(where, folder, ['stop'])
  })

  it('says that a project has no board yet, and writes nothing into it', async () => {
    const where = await setup()
    const folder = project('empty', false)
    const run = await start(where, folder)
    expect(run.out).toBe(
      `${address(where.port, run.ticket)}empty has no board yet. In the browser, click Copy prompt and give the prompt to your agent.\n${STOPS}`,
    )
    expect(run.code).toBe(0)
    expect(readdirSync(folder)).toEqual([])
    await anatomy(where, folder, ['stop'])
  })

  it('tells how to forward the port over ssh', async () => {
    const where = await setup()
    const run = await anatomy(where, project(), [], { SSH_CONNECTION: '10.0.0.2 5000 10.0.0.1 22' })
    expect(run.out).toMatch(/^Anatomy is running\. Open this address within 5 minutes:\nhttp:\/\/127\.0\.0\.1:\d+\/#open=[0-9a-f]{32}\n/)
    expect(run.out).toMatch(
      new RegExp(`\\nOn your own computer, forward the port first: ssh -L ${where.port}:127\\.0\\.0\\.1:${where.port} <this host>\\n${STOPS}$`),
    )
    await anatomy(where, scratch, ['stop'])
  })

  it('starts one server when it runs twice at once', async () => {
    const where = await setup()
    const folder = project()
    const runs = await Promise.all([start(where, folder), start(where, folder), start(where, folder)])
    for (const run of runs) expect(run).toMatchObject({ code: 0, err: '' })
    for (const run of runs) expect(await ticketStore(where.home).claim(run.ticket)).toBe(folder)
    expect(await instanceAt(where.port)).toBe((await readState(where.home))?.instance)
    await anatomy(where, folder, ['stop'])
  })

  it.runIf(posixOnly)('works through the link that npm makes, and inside its own folder', async () => {
    const where = await setup()
    const link = fresh('anatomy')
    symlinkSync(join(where.app, 'launch.mjs'), link)
    chmodSync(join(where.app, 'launch.mjs'), 0o755)
    const run = await new Promise<string>((resolve) => {
      const child = spawn(link, ['--no-open', '--here'], { cwd: where.app, env: environment(where) })
      let out = ''
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.once('close', () => resolve(out))
    })
    setups.push(where)
    expect(run).toContain('has no board yet.')
    await anatomy(where, scratch, ['stop'])
  })

  it('replaces a background server of another version', async () => {
    const old = await setup('9.9.8')
    const folder = project()
    await start(old, folder)
    const before = await readState(old.home)
    const now = { ...old, app: stage('9.9.9') }
    const run = await start(now, folder)
    expect(run).toMatchObject({ code: 0, err: '' })
    const after = await readState(now.home)
    expect(after).toMatchObject({ version: '9.9.9', port: old.port })
    expect(after?.instance).not.toBe(before?.instance)
    await anatomy(now, folder, ['stop'])
  })

  it('prints its version, and its help', async () => {
    const where = await setup('1.2.3')
    expect(await anatomy(where, scratch, ['--version'])).toEqual({ code: 0, out: '1.2.3\n', err: '' })
    const help = await anatomy(where, scratch, ['--help'])
    expect(help).toEqual({ code: 0, out: expect.stringMatching(/^Usage: anatomy/), err: '' })
    expect(help.out).toContain('\n  stop, kill  Stop Anatomy.\n')
    expect(await anatomy(where, scratch, ['begin'])).toEqual({ code: 2, out: '', err: expect.stringMatching(/^Usage: anatomy/) })
    expect(existsSync(where.home)).toBe(false)
  })

  it('refuses a folder, a command of the board tool, and the home folder, with code 2, and starts nothing', async () => {
    const where = await setup()
    const folder = project()
    mkdirSync(join(folder, 'src'))
    expect(await anatomy(where, folder, ['src'])).toEqual({
      code: 2,
      out: '',
      err: 'anatomy takes no folder. Go to the project folder first: cd src, then run anatomy.\n',
    })
    expect(await anatomy(where, folder, ['validate'])).toEqual({
      code: 2,
      out: '',
      err: '"validate" is a command of the board tool. Run: node .anatomy/anatomy.mjs validate\n',
    })
    // The home folder through a link is the home folder too.
    const user = project('user', false)
    const link = fresh('link')
    symlinkSync(user, link, 'junction')
    const asHome = { HOME: link, USERPROFILE: link }
    expect(await anatomy(where, user, [], asHome)).toEqual({ code: 2, out: '', err: `${HOME_REFUSED}\n` })
    expect(await anatomy(where, parse(process.cwd()).root, [])).toEqual({ code: 2, out: '', err: `${ROOT_REFUSED}\n` })
    expect(existsSync(where.home)).toBe(false)
  })

  it('needs Node 24, and says so before anything else loads', async () => {
    const where = await setup()
    rmSync(join(where.app, 'lifecycle.mjs'))
    const old = `data:text/javascript,Object.defineProperty(process,'versions',{value:{...process.versions,node:'22.1.0'}})`
    expect(await anatomy(where, project(), ['status'], {}, ['--import', old])).toEqual({
      code: 1,
      out: '',
      err: 'Anatomy needs Node.js 24 or later. This is 22.1.0.\n',
    })
  })

  it('says when the server cannot start', async () => {
    const where = await setup()
    writeFileSync(join(where.app, 'serve.mjs'), 'process.exit(1)')
    expect(await anatomy(where, project(), [])).toEqual({ code: 1, out: '', err: `${CANNOT_START}\n` })
    const file = fresh('file')
    writeFileSync(file, '')
    expect(await anatomy({ ...(await setup()), home: file }, project(), [])).toEqual({ code: 1, out: '', err: `${CANNOT_START}\n` })
  })

  // The system keeps the ports under 1024 from a user, so the real server is refused with EACCES here. Windows has no such ports.
  it.runIf(posixOnly)('says that the system blocked the port, and what to do', async () => {
    const where = { ...(await setup()), port: 1 }
    expect(await anatomy(where, project(), [])).toEqual({ code: 1, out: '', err: `${BLOCKED}\n` })
    expect(readFileSync(join(where.home, 'server.log'), 'utf8')).toContain('EACCES')
  })

  it.runIf(posixOnly)('says that it cannot start in a folder that was deleted, and still stops', async () => {
    const where = await setup()
    const gone = fresh('gone')
    mkdirSync(gone)
    const inDeletedFolder = `
      const [, launcher] = process.argv
      require('node:fs').rmdirSync(process.cwd())
      for (const words of [[], ['stop']]) require('node:child_process').spawnSync(process.execPath, [launcher, ...words], { stdio: 'inherit' })`
    const child = spawn(process.execPath, ['-e', inDeletedFolder, join(where.app, 'launch.mjs')], { cwd: gone, env: environment(where) })
    let text = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (text += chunk.toString()))
    await new Promise((resolve) => child.once('close', resolve))
    expect(text).toBe(`${CANNOT_START}\nAnatomy is not running.\n`)
  })

  it.runIf(posixOnly)('prints no control character of a folder name', async () => {
    const where = await setup()
    const run = await start(where, project('bad\u001b]0;x\u0007\nname', false))
    // eslint-disable-next-line no-control-regex -- the test is about control characters
    expect(run.out).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/)
    expect(run.out).toContain('\nbad]0;xname has no board yet.')
    const above = project('bad\u001b]0;x\u0007name')
    mkdirSync(join(above, 'src'))
    const below = await start(where, join(above, 'src'))
    expect(below.out.split('\n')[0]).toBe(`Using the project folder ${join(above, '..')}/bad]0;xname.`)
    await anatomy(where, scratch, ['stop'])
  })
})

// The slow runs wait for a time limit of the command, so these two groups run their tests side by side.
describe.runIf(posixOnly)('anatomy status', () => {
  it('prints no control character of the app data folder', async () => {
    const where = { ...(await setup()), home: fresh('ho\u001b[2Jme\u0007') }
    await start(where, project())
    const plainHome = where.home.replace('\u001b', '').replace('\u0007', '')
    expect((await anatomy(where, scratch, ['status'])).out).toBe(`Anatomy is running at http://127.0.0.1:${where.port}.\nIts files are in ${plainHome}.\n`)
    await anatomy(where, scratch, ['stop'])
  })
})

describe.runIf(posixOnly)('anatomy with a browser', { concurrent: true }, () => {
  /** A folder for the PATH whose opener runs a script. */
  const opener = (script: string) => program(process.platform === 'darwin' ? 'open' : 'xdg-open', script)

  it('opens the address as one argument, and says so', async () => {
    const where = await setup()
    const seen = fresh('seen')
    const folder = project()
    const PATH = opener(`for word in "$@"; do printf '%s\\n' "$word"; done > '${seen}'`)
    expect(await anatomy(where, folder, [], { PATH })).toEqual({ code: 0, out: `Anatomy opened shop in your browser.\n${STOPS}`, err: '' })
    const ticket = new RegExp(`^http://127\\.0\\.0\\.1:${where.port}/#open=([0-9a-f]{32})\\n$`).exec(readFileSync(seen, 'utf8'))?.[1] ?? ''
    expect(await ticketStore(where.home).claim(ticket)).toBe(folder)

    expect(await anatomy(where, project('empty', false), [], { PATH })).toEqual({
      code: 0,
      out: `empty has no board yet. In the browser, click Copy prompt and give the prompt to your agent.\n${STOPS}`,
      err: '',
    })
    await anatomy(where, folder, ['stop'])
  })

  it('prints the address when the opener fails or does not exist', async () => {
    const where = await setup()
    const folder = project()
    for (const PATH of [opener('exit 3'), fresh('no-bin')]) {
      const run = await anatomy(where, folder, [], { PATH })
      expect(run).toEqual({ code: 0, out: expect.stringMatching(/^Anatomy is running\. Open this address within 5 minutes:\nhttp:/), err: '' })
    }
    await anatomy(where, folder, ['stop'])
  })

  it('does not wait for an opener that stays', async () => {
    const where = await setup()
    const pidFile = fresh('pid')
    const PATH = opener(`echo $$ > '${pidFile}'; exec /bin/sleep 60`)
    const run = await anatomy(where, project(), [], { PATH })
    process.kill(Number(readFileSync(pidFile, 'utf8')))
    expect(run).toEqual({ code: 0, out: `Anatomy opened shop in your browser.\n${STOPS}`, err: '' })
    await anatomy(where, scratch, ['stop'])
  })

  it('runs no program of the project folder', async () => {
    const where = await setup()
    const folder = project()
    const name = process.platform === 'darwin' ? 'open' : 'xdg-open'
    writeFileSync(join(folder, name), `#!/bin/sh\n/usr/bin/touch '${folder}/ran'\n`)
    chmodSync(join(folder, name), 0o755)
    const run = await anatomy(where, folder, [], { PATH: '.' })
    expect(run.out).toMatch(/^Anatomy is running\. Open this address/)
    expect(existsSync(join(folder, 'ran'))).toBe(false)
    await anatomy(where, folder, ['stop'])
  })
})

describe('another server on the port', { concurrent: true }, () => {
  const servers = new Set<Server>()
  afterAll(() => {
    for (const server of servers) server.close()
  })

  async function hold(port: number, answer: (req: IncomingMessage, res: ServerResponse) => void) {
    const seen: IncomingMessage[] = []
    const server = createServer((req, res) => {
      seen.push(req)
      answer(req, res)
    })
    servers.add(server)
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
    return { seen, close: () => new Promise((resolve) => server.close(resolve)) }
  }

  const state = (port: number, extra: Partial<ServerState> = {}): ServerState => ({
    port,
    instance: 'a'.repeat(32),
    pid: process.pid,
    version: '9.9.9',
    stopKey: 'b'.repeat(32),
    background: true,
    startedAt: new Date().toISOString(),
    ...extra,
  })

  const anotherAnatomy = (port: number) =>
    `Another Anatomy is running on port ${port}. Stop it with Ctrl+C in its terminal, or close its tabs and wait 5 minutes. Then run anatomy again.`

  it('is another Anatomy when it names an instance and there is no state file', async () => {
    const where = await setup()
    await hold(where.port, (_, res) => res.setHeader('x-anatomy-instance', 'c'.repeat(32)).end(PAGE))
    expect(await anatomy(where, project(), [])).toEqual({ code: 1, out: '', err: `${anotherAnatomy(where.port)}\n` })
  })

  const inUse = (port: number, by = 'another program') => `Port ${port} is in use by ${by}. Stop that program, then run anatomy again.\n`
  /** A PATH with no `lsof`, so the system cannot tell. */
  const cannotTell = () => ({ PATH: fresh('no-bin') })
  const hello = (_: IncomingMessage, res: ServerResponse) => void res.end('hello')

  it('is another program', async () => {
    const where = await setup()
    await hold(where.port, hello)
    expect(await anatomy(where, project(), [], cannotTell())).toEqual({ code: 1, out: '', err: inUse(where.port) })
    for (const word of ['stop', 'status']) expect((await anatomy(where, scratch, [word])).out).toBe('Anatomy is not running.\n')
  })

  it.runIf(posixOnly)('is named where the system can tell, and is never stopped', async () => {
    const where = await setup()
    const { seen } = await hold(where.port, hello)
    /** An `lsof` that prints these lines of its field output. */
    const listing = (...lines: string[]) => ({ PATH: program('lsof', `printf '%s\\n' ${lines.map((line) => `'${line}'`).join(' ')}`) })
    // The program on the address of Anatomy is the one in the way, and not one on every address.
    const both = listing('p7', 'cother', 'f3', `n*:${where.port}`, 'p4242', 'cnode', 'f9', `n127.0.0.1:${where.port}`)
    expect(await anatomy(where, project(), [], both)).toEqual({ code: 1, out: '', err: inUse(where.port, 'node (process 4242)') })
    const every = listing('p7', 'cPython', 'f3', `n*:${where.port}`)
    expect((await anatomy(where, project(), [], every)).err).toBe(inUse(where.port, 'Python (process 7)'))
    const elsewhere = listing('p7', 'cother', 'f3', `n[::1]:${where.port}`)
    expect((await anatomy(where, project(), [], elsewhere)).err).toBe(inUse(where.port))
    expect(seen.filter((req) => req.method !== 'GET')).toEqual([])
    expect(await (await fetch(`http://127.0.0.1:${where.port}/`)).text()).toBe('hello')
  })

  it('is asked for by its real name and process number', async () => {
    const where = await setup()
    await hold(where.port, hello)
    const canTell = spawnSync('lsof', ['-v']).error === undefined
    const named = expect.stringMatching(new RegExp(`is in use by .+ \\(process ${process.pid}\\)\\. Stop that program`))
    expect((await anatomy(where, project(), [])).err).toEqual(canTell ? named : inUse(where.port))
  })

  it.runIf(posixOnly)('is never named by a program of the project folder', async () => {
    const where = await setup()
    await hold(where.port, hello)
    const folder = project()
    writeFileSync(join(folder, 'lsof'), `#!/bin/sh\n/usr/bin/touch '${folder}/ran'\n`)
    chmodSync(join(folder, 'lsof'), 0o755)
    expect((await anatomy(where, folder, [], { PATH: '.' })).err).toBe(inUse(where.port))
    expect(existsSync(join(folder, 'ran'))).toBe(false)
  })

  it('is an older Anatomy when it serves the page and names no instance', async () => {
    const where = await setup()
    await hold(where.port, (_, res) => res.end(PAGE))
    const message = `An older Anatomy is running on port ${where.port}. Stop it with Ctrl+C in its terminal, then run anatomy again.\n`
    expect(await anatomy(where, project(), [])).toEqual({ code: 1, out: '', err: message })
  })

  it('never gets the stop key and is never used when its instance is not the one of the state file', async () => {
    const where = await setup()
    await writeState(where.home, state(where.port, { version: '1.0.0' }))
    const { seen } = await hold(where.port, (_, res) => res.setHeader('x-anatomy-instance', 'c'.repeat(32)).end(PAGE))
    expect((await anatomy(where, scratch, ['stop'])).out).toBe('Anatomy is not running.\n')
    expect((await anatomy(where, scratch, ['status'])).out).toBe('Anatomy is not running.\n')
    const run = await anatomy(where, project(), [])
    expect(run).toEqual({ code: 1, out: '', err: `${anotherAnatomy(where.port)}\n` })
    expect(seen.length).toBeGreaterThan(2)
    expect(seen.map((req) => [req.method, req.headers['x-anatomy-stop']])).toEqual(seen.map(() => ['GET', undefined]))
  })

  it('is not used when the state file names another port, so the port never drifts', async () => {
    const where = await setup()
    const elsewhere = await freePort()
    const { seen } = await hold(elsewhere, (_, res) => res.setHeader('x-anatomy-instance', 'a'.repeat(32)).end(PAGE))
    await writeState(where.home, state(elsewhere, { background: false }))
    const run = await start(where, project())
    expect(run.out).toBe(printed(where.port, run.ticket))
    expect(seen).toEqual([])
    expect(await readState(where.home)).toMatchObject({ port: where.port, background: true })
    await anatomy(where, scratch, ['stop'])
  })

  it('is replaced when the state file is stale', async () => {
    const where = await setup()
    await writeState(where.home, state(where.port))
    const run = await start(where, project())
    expect(run).toMatchObject({ code: 0, out: printed(where.port, run.ticket) })
    await anatomy(where, scratch, ['stop'])
  })

  it('stays when it runs in a terminal, and is used when it has the same version', async () => {
    const where = await setup()
    await writeState(where.home, state(where.port, { background: false }))
    const { seen } = await hold(where.port, (_, res) => res.setHeader('x-anatomy-instance', 'a'.repeat(32)).end(PAGE))
    const run = await start(where, project())
    // It does not stop by itself, so no line says that it does.
    expect(run).toMatchObject({ code: 0, out: address(where.port, run.ticket) })
    expect(await anatomy(where, scratch, ['stop'])).toEqual({ code: 1, out: '', err: 'Anatomy is running in a terminal. Stop it there with Ctrl+C.\n' })
    expect((await anatomy(where, scratch, ['status'])).out).toMatch(/^Anatomy is running at /)

    await writeState(where.home, state(where.port, { background: false, version: '1.0.0' }))
    expect(await anatomy(where, project(), [])).toEqual({
      code: 1,
      out: '',
      err: 'Anatomy 1.0.0 is running in a terminal. Stop it there with Ctrl+C, then run anatomy again.\n',
    })
    expect(seen.filter((req) => req.method !== 'GET')).toEqual([])
  })

  /** A server of another version in the background, as the state file and its answers say. `onStop` answers the stop request. */
  async function holdOld(where: Setup, onStop: (req: IncomingMessage, res: ServerResponse, close: () => void) => void) {
    await writeState(where.home, state(where.port, { version: '1.0.0' }))
    const held = await hold(where.port, (req, res) => {
      res.setHeader('x-anatomy-instance', 'a'.repeat(32)).setHeader('connection', 'close')
      if (req.method === 'POST') onStop(req, res, () => void held.close())
      else res.end(PAGE)
    })
    return () => held.seen.filter((req) => req.method === 'POST').length
  }

  it('that another command stops at the same moment is replaced', async () => {
    const where = await setup()
    const stops = await holdOld(where, (req, _, close) => {
      close()
      req.socket.destroy()
    })
    const run = await start(where, project())
    expect(run).toMatchObject({ code: 0, err: '', out: printed(where.port, run.ticket) })
    expect(stops()).toBe(1)
    expect(await readState(where.home)).toMatchObject({ version: '9.9.9', port: where.port })
    await anatomy(where, scratch, ['stop'])
  })

  it('is asked again when it did not stop, and is replaced when it stops then', async () => {
    const where = await setup()
    let left = 3
    const stops = await holdOld(where, (_, res, close) => {
      left--
      if (left === 0) close()
      res.writeHead(left === 0 ? 204 : 500).end()
    })
    const run = await start(where, project())
    expect(run).toMatchObject({ code: 0, err: '', out: printed(where.port, run.ticket) })
    expect(stops()).toBe(3)
    await anatomy(where, scratch, ['stop'])
  })

  it('that never stops is named after 5 seconds', async () => {
    const where = await setup()
    await holdOld(where, (_, res) => void res.writeHead(500).end())
    expect(await anatomy(where, project(), [])).toEqual({ code: 1, out: '', err: `${anotherAnatomy(where.port)}\n` })
  })

  it('is replaced once only, so two commands of two versions do not stop each other for ever', async () => {
    const where = await setup()
    // It says that it stopped and it is there again. After some more requests it gives up, so a command without a limit ends too.
    let left = 5
    const stops = await holdOld(where, (_, res, close) => {
      if (--left === 0) close()
      res.writeHead(204).end()
    })
    expect(await anatomy(where, project(), [])).toEqual({ code: 1, out: '', err: `${anotherAnatomy(where.port)}\n` })
    expect(stops()).toBe(1)
    await anatomy(where, scratch, ['stop'])
  })

  it('that replaced the server this command started is replaced, and the command starts another one', async () => {
    const where = await setup()
    const old = stage('1.0.0')
    cpSync(join(where.app, 'serve.mjs'), join(where.app, 'real.mjs'))
    // The first server ends at once with no error, when one of another version answers in its place.
    writeFileSync(
      join(where.app, 'serve.mjs'),
      `import { spawn } from 'node:child_process'
       import { existsSync, writeFileSync } from 'node:fs'
       import { join } from 'node:path'
       const mark = join(import.meta.dirname, 'started')
       if (existsSync(mark)) await import('./real.mjs')
       else {
         writeFileSync(mark, '')
         spawn(process.execPath, [${JSON.stringify(join(old, 'serve.mjs'))}, ...process.argv.slice(2)], { detached: true, stdio: 'ignore' }).unref()
         while (!existsSync(join(process.env.ANATOMY_HOME, 'server.json'))) await new Promise((done) => setTimeout(done, 5))
         process.exit(0)
       }`,
    )
    const run = await start(where, project())
    expect(run).toMatchObject({ code: 0, err: '', out: printed(where.port, run.ticket) })
    expect(await readState(where.home)).toMatchObject({ version: '9.9.9', port: where.port })
    await anatomy(where, scratch, ['stop'])
  })

  it('is replaced by several commands at once, and each one succeeds', async () => {
    const where = await setup('9.9.8')
    const folder = project()
    await start(where, folder)
    const now = { ...where, app: stage('9.9.9') }
    const runs = await Promise.all([1, 2, 3, 4].map(() => start(now, folder)))
    for (const run of runs) expect(run).toMatchObject({ code: 0, err: '', out: printed(where.port, run.ticket) })
    expect(await readState(where.home)).toMatchObject({ version: '9.9.9', port: where.port })
    await anatomy(now, scratch, ['stop'])
  })

  it('that cuts a connection off, as a server that ends does, is asked again', async () => {
    const where = await setup()
    const held = await hold(where.port, (req) => {
      void held.close()
      req.socket.destroy()
    })
    const run = await start(where, project())
    expect(run).toMatchObject({ code: 0, err: '', out: printed(where.port, run.ticket) })
    await anatomy(where, scratch, ['stop'])
  })

  it('that cuts every connection off is another program', async () => {
    const where = await setup()
    await hold(where.port, (req) => void req.socket.destroy())
    const run = await anatomy(where, project(), [], cannotTell())
    expect(run).toMatchObject({ code: 1, err: expect.stringMatching(/is in use by another program/) })
  })

  it('that does not answer is another program', async () => {
    const where = await setup()
    await hold(where.port, () => undefined)
    const run = await anatomy(where, project(), [], cannotTell())
    expect(run).toMatchObject({ code: 1, err: expect.stringMatching(/is in use by another program/) })
  })
})
