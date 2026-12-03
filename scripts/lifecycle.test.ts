import { spawn, type ChildProcess } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { request } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { ensurePrivateFolder, home } from './release/home.mjs'
import { clearState, idleCounter, logError, mayStop, readState, sweepState, versionIn, watchIdle, writeState, type ServerState } from './release/lifecycle.mjs'
import { ticketStore } from './release/tickets.mjs'

// The life of the local server: its state file, the launch tickets, the stop request, and the idle stop.
// Every server here runs on a free port with a temporary `ANATOMY_HOME`. Nothing touches the real app data folder.

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'anatomy-lifecycle-')))
let counter = 0
/** A path in the scratch folder that does not exist yet. */
const fresh = (name = 'home') => join(scratch, `${name}-${counter++}`)

const running = new Set<ChildProcess>()
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
afterAll(() => {
  for (const child of running) child.kill('SIGKILL')
  rmSync(scratch, { recursive: true, force: true })
})

/** Mode bits and file owners mean nothing on Windows, where the profile folder of the user is the protection. */
const posix = process.platform !== 'win32'
const mode = (path: string) => statSync(path).mode & 0o777
/** Makes this process look like another user, so a file it wrote is a file of someone else. */
const asAnotherUser = () => vi.spyOn(process as Required<Pick<typeof process, 'getuid'>>, 'getuid').mockReturnValue((process.getuid?.() ?? 0) + 1)

describe('the app data folder', () => {
  it('is ANATOMY_HOME when it is set, as an absolute path, on every platform', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      expect(home({ ANATOMY_HOME: join(scratch, 'mine'), HOME: '/u', LOCALAPPDATA: 'C:\\x' }, platform)).toBe(join(scratch, 'mine'))
    }
    expect(home({ ANATOMY_HOME: 'mine' }, 'linux')).toBe(join(process.cwd(), 'mine'))
  })

  it('is in Application Support on macOS', () => {
    expect(home({ HOME: '/Users/ada' }, 'darwin')).toBe('/Users/ada/Library/Application Support/Anatomy')
    expect(home({ HOME: '/Users/ada', ANATOMY_HOME: '' }, 'darwin')).toBe('/Users/ada/Library/Application Support/Anatomy')
    expect(home({}, 'darwin')).toBe(`${homedir()}/Library/Application Support/Anatomy`)
  })

  it('is in the local app data on Windows', () => {
    expect(home({ LOCALAPPDATA: 'C:\\Users\\ada\\AppData\\Local' }, 'win32')).toBe('C:\\Users\\ada\\AppData\\Local\\Anatomy')
    expect(home({ USERPROFILE: 'C:\\Users\\ada' }, 'win32')).toBe('C:\\Users\\ada\\AppData\\Local\\Anatomy')
  })

  it('is in the state folder on Linux and the others, and a relative state folder is ignored', () => {
    expect(home({ HOME: '/home/ada' }, 'linux')).toBe('/home/ada/.local/state/anatomy')
    expect(home({ HOME: '/home/ada', XDG_STATE_HOME: '/data/state' }, 'linux')).toBe('/data/state/anatomy')
    expect(home({ HOME: '/home/ada', XDG_STATE_HOME: 'state' }, 'linux')).toBe('/home/ada/.local/state/anatomy')
    expect(home({ HOME: '/home/ada', XDG_STATE_HOME: '' }, 'freebsd')).toBe('/home/ada/.local/state/anatomy')
  })

  it('is made for this user only, and closed again when it was open', async () => {
    const dir = fresh()
    await ensurePrivateFolder(dir)
    expect(lstatSync(dir).isDirectory()).toBe(true)
    if (!posix) return
    expect(mode(dir)).toBe(0o700)
    chmodSync(dir, 0o777)
    await ensurePrivateFolder(dir)
    expect(mode(dir)).toBe(0o700)
  })

  it('is refused as a link, as a file, and as a folder of another user', async () => {
    const real = fresh('real')
    mkdirSync(real)
    const link = fresh('link')
    symlinkSync(real, link)
    await expect(ensurePrivateFolder(link)).rejects.toThrow()
    const file = fresh('file')
    writeFileSync(file, '')
    await expect(ensurePrivateFolder(file)).rejects.toThrow()
    if (!posix) return
    asAnotherUser()
    await expect(ensurePrivateFolder(real)).rejects.toThrow()
  })
})

describe('the idle counter', () => {
  it('is true at the tenth tick in a row with no request, and not before', () => {
    const idle = idleCounter()
    expect(Array.from({ length: 10 }, () => idle.tick())).toEqual([...Array.from({ length: 9 }, () => false), true])
  })

  it('starts again at every request', () => {
    const idle = idleCounter(3)
    expect([idle.tick(), idle.tick()]).toEqual([false, false])
    idle.seen()
    expect([idle.tick(), idle.tick(), idle.tick()]).toEqual([false, false, true])
  })
})

describe('the idle stop', () => {
  it('comes once, after five quiet minutes', () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    watchIdle(stop)
    vi.advanceTimersByTime(299_000)
    expect(stop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(600_000)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('waits while requests come in, and never comes after the watch ended', () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    const watch = watchIdle(stop)
    for (let minute = 0; minute < 30; minute++) {
      vi.advanceTimersByTime(60_000)
      watch.seen()
    }
    expect(stop).not.toHaveBeenCalled()
    watch.end()
    vi.advanceTimersByTime(3_600_000)
    expect(stop).not.toHaveBeenCalled()
  })

  it('waits while a request runs, and counts from its end', () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    let runs = true
    watchIdle(stop, () => runs)
    vi.advanceTimersByTime(3_600_000)
    expect(stop).not.toHaveBeenCalled()
    runs = false
    vi.advanceTimersByTime(299_000)
    expect(stop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('does not come when the computer slept for an hour, which is one tick', () => {
    vi.useFakeTimers()
    const stop = vi.fn()
    watchIdle(stop)
    vi.advanceTimersByTime(30_000)
    // The clock moves and no timer runs, as in a sleep.
    vi.setSystemTime(Date.now() + 3_600_000)
    vi.advanceTimersByTime(30_000)
    expect(stop).not.toHaveBeenCalled()
  })
})

describe('a launch ticket', () => {
  const ID = 'a'.repeat(32)
  /** A ticket file written by hand. */
  function plant(dir: string, value: unknown, id = ID) {
    mkdirSync(join(dir, 'tickets'), { recursive: true, mode: 0o700 })
    const file = join(dir, 'tickets', `${id}.json`)
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 })
    return file
  }
  const good = (path: string) => ({ path, issuedAt: new Date().toISOString() })

  it('carries a folder, once, in a file and a folder that only this user can read', async () => {
    const dir = fresh()
    const tickets = ticketStore(dir)
    const project = join(scratch, 'a project with spaces and ü')
    const id = await tickets.issue(project)
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(readdirSync(join(dir, 'tickets'))).toEqual([`${id}.json`])
    expect(JSON.parse(readFileSync(join(dir, 'tickets', `${id}.json`), 'utf8'))).toEqual({ path: project, issuedAt: expect.any(String) })
    if (posix) {
      expect(mode(dir)).toBe(0o700)
      expect(mode(join(dir, 'tickets'))).toBe(0o700)
      expect(mode(join(dir, 'tickets', `${id}.json`))).toBe(0o600)
    }
    expect(await tickets.claim(id)).toBe(project)
    expect(await tickets.claim(id)).toBeUndefined()
    expect(readdirSync(join(dir, 'tickets'))).toEqual([])
  })

  it('is another one each time, and another store of the same folder claims it', async () => {
    const dir = fresh()
    const [one, two] = [await ticketStore(dir).issue(scratch), await ticketStore(dir).issue(scratch)]
    expect(one).not.toBe(two)
    expect(await ticketStore(dir).claim(one)).toBe(scratch)
    expect(await ticketStore(dir).claim(two)).toBe(scratch)
  })

  it('goes to one of two claims that come at once', async () => {
    const dir = fresh()
    const [here, there] = [ticketStore(dir), ticketStore(dir)]
    for (let round = 0; round < 20; round++) {
      const id = await here.issue(scratch)
      const claims = await Promise.all([here.claim(id), there.claim(id), here.claim(id)])
      expect(claims.filter((path) => path !== undefined)).toEqual([scratch])
    }
  })

  it('is not issued for a path that is not absolute, holds a zero byte, or does not fit', async () => {
    const tickets = ticketStore(fresh())
    for (const path of ['', 'project', './project', '../project', `${scratch}\0x`, `/${'x'.repeat(4096)}`])
      await expect(tickets.issue(path), path).rejects.toThrow()
  })

  it('is refused with an id of any other form, and no file outside the folder moves', async () => {
    const dir = fresh()
    plant(dir, good(scratch))
    const outside = join(dir, 'server.json')
    writeFileSync(outside, '{}')
    const ids = ['', 'a'.repeat(31), 'a'.repeat(33), 'A'.repeat(32), '../server', `${'a'.repeat(32)}.json`, `../tickets/${ID}`, `${'a'.repeat(31)}/`, `${ID}\n`]
    for (const id of [...ids, undefined, null, 1, [ID], {}]) expect(await ticketStore(dir).claim(id as string), JSON.stringify(id)).toBeUndefined()
    expect(readFileSync(outside, 'utf8')).toBe('{}')
    expect(await ticketStore(dir).claim(ID)).toBe(scratch)
  })

  it('is refused when no ticket folder exists, and claiming makes none', async () => {
    const dir = fresh()
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
    expect(existsSync(dir)).toBe(false)
  })

  it('is refused after 5 minutes, by the time in the file', async () => {
    const dir = fresh()
    const tickets = ticketStore(dir)
    vi.useFakeTimers({ toFake: ['Date'] })
    const [inTime, late] = [await tickets.issue(scratch), await tickets.issue(scratch)]
    vi.setSystemTime(Date.now() + 299_000)
    expect(await tickets.claim(inTime)).toBe(scratch)
    vi.setSystemTime(Date.now() + 2_000)
    expect(await tickets.claim(late)).toBeUndefined()
    // A late ticket is used up too.
    expect(readdirSync(join(dir, 'tickets'))).toEqual([])
  })

  it('is claimed after the clock went back by some seconds', async () => {
    const tickets = ticketStore(fresh())
    vi.useFakeTimers({ toFake: ['Date'] })
    const id = await tickets.issue(scratch)
    vi.setSystemTime(Date.now() - 4_000)
    expect(await tickets.claim(id)).toBe(scratch)
  })

  it('is refused from the future, so a ticket never lives much longer than 5 minutes', async () => {
    const dir = fresh()
    plant(dir, { path: scratch, issuedAt: new Date(Date.now() + 10_000).toISOString() })
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
    plant(dir, { path: scratch, issuedAt: new Date(Date.now() + 60_000).toISOString() })
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
  })

  it('is refused when its file is not a small file with an absolute path and a time', async () => {
    const dir = fresh()
    const now = new Date().toISOString()
    const bad: unknown[] = [
      '',
      'not json',
      'null',
      '[]',
      { path: scratch },
      { issuedAt: now },
      { path: 'project', issuedAt: now },
      { path: 7, issuedAt: now },
      { path: `${scratch}\0`, issuedAt: now },
      { path: scratch, issuedAt: 'yesterday' },
      { path: scratch, issuedAt: 5 },
      `${JSON.stringify(good(scratch))}${' '.repeat(4096)}`,
    ]
    for (const value of bad) {
      plant(dir, value)
      expect(await ticketStore(dir).claim(ID), JSON.stringify(value).slice(0, 60)).toBeUndefined()
      expect(existsSync(join(dir, 'tickets', `${ID}.json`))).toBe(false)
    }
  })

  it('is refused as a symbolic link, as a hard link, and as a folder, and what it points to stays', async () => {
    const dir = fresh()
    mkdirSync(join(dir, 'tickets'), { recursive: true, mode: 0o700 })
    const file = join(dir, 'tickets', `${ID}.json`)
    const target = fresh('target')
    writeFileSync(target, JSON.stringify(good(scratch)), { mode: 0o600 })
    symlinkSync(target, file)
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
    linkSync(target, file)
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
    expect(JSON.parse(readFileSync(target, 'utf8'))).toMatchObject({ path: scratch })
    mkdirSync(file)
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
  })

  it.runIf(posix)('is refused when another user owns it, or could have written it', async () => {
    const dir = fresh()
    const file = plant(dir, good(scratch))
    const uid = process.getuid!()
    // The folder is of this user and the file is not.
    const other = asAnotherUser().mockReturnValueOnce(uid)
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
    expect(existsSync(file)).toBe(false)
    // The folder is of another user, so nothing in it is touched.
    plant(dir, good(scratch))
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
    expect(existsSync(file)).toBe(true)
    other.mockRestore()
    chmodSync(file, 0o622)
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
  })

  it('is refused while the ticket folder is a link, or open to other users, and a new ticket closes the folder', async () => {
    const dir = fresh()
    const elsewhere = fresh('elsewhere')
    plant(elsewhere, good(scratch))
    mkdirSync(dir)
    symlinkSync(join(elsewhere, 'tickets'), join(dir, 'tickets'))
    expect(await ticketStore(dir).claim(ID)).toBeUndefined()
    await expect(ticketStore(dir).issue(scratch)).rejects.toThrow()
    await expect(ticketStore(dir).sweep()).rejects.toThrow()
    expect(readdirSync(join(elsewhere, 'tickets'))).toEqual([`${ID}.json`])
    if (!posix) return
    chmodSync(join(elsewhere, 'tickets'), 0o777)
    expect(await ticketStore(elsewhere).claim(ID)).toBeUndefined()
    const id = await ticketStore(elsewhere).issue(scratch)
    expect(mode(join(elsewhere, 'tickets'))).toBe(0o700)
    expect(await ticketStore(elsewhere).claim(id)).toBe(scratch)
  })

  it('leaves no temporary file behind', async () => {
    const dir = fresh()
    await ticketStore(dir).issue(scratch)
    expect(readdirSync(join(dir, 'tickets')).filter((name) => !/^[0-9a-f]{32}\.json$/.test(name))).toEqual([])
  })

  it('is swept away when it is old, and a fresh ticket and a file of another kind stay', async () => {
    const dir = fresh()
    const tickets = ticketStore(dir)
    await tickets.sweep()
    const kept = await tickets.issue(scratch)
    const past = new Date(Date.now() - 301_000)
    const old = ['b'.repeat(32) + '.json', `${'c'.repeat(32)}.claimed`, `${'d'.repeat(32)}.json.0123456789abcdef.tmp`]
    for (const name of [...old, 'notes.txt']) {
      writeFileSync(join(dir, 'tickets', name), 'x')
      utimesSync(join(dir, 'tickets', name), past, past)
    }
    await tickets.sweep()
    expect(readdirSync(join(dir, 'tickets')).sort()).toEqual([`${kept}.json`, 'notes.txt'].sort())
  })
})

const state = (over: Partial<ServerState> = {}): ServerState => ({
  port: 4999,
  instance: 'a'.repeat(32),
  pid: process.pid,
  version: '0.3.0',
  stopKey: 'b'.repeat(32),
  background: true,
  startedAt: '2026-12-02T10:00:00.000Z',
  ...over,
})

/** The id of a process that ran and ended. */
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ['--version'], { stdio: 'ignore' })
  await new Promise((resolve) => child.once('exit', resolve))
  return child.pid!
}

describe('the state file', () => {
  it('is written whole, for this user only, into a folder that did not exist, and read back', async () => {
    const dir = join(fresh(), 'deep')
    await writeState(dir, state())
    expect(await readState(dir)).toEqual(state())
    expect(readdirSync(dir)).toEqual(['server.json'])
    if (posix) {
      expect(mode(dir)).toBe(0o700)
      expect(mode(join(dir, 'server.json'))).toBe(0o600)
    }
  })

  it('is missing when there is none', async () => {
    expect(await readState(fresh())).toBeUndefined()
  })

  it('counts as the state of a running server when the system refuses to say whether its process runs', async () => {
    const dir = fresh()
    await writeState(dir, state())
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
    })
    expect(await readState(dir)).toEqual(state())
    expect(kill).toHaveBeenCalledWith(process.pid, 0)
  })

  it('leaves no temporary file when it cannot be written', async () => {
    const dir = fresh()
    mkdirSync(join(dir, 'server.json', 'in the way'), { recursive: true })
    await expect(writeState(dir, state())).rejects.toThrow()
    expect(readdirSync(dir)).toEqual(['server.json'])
  })

  it('has its temporary files swept away when a crash left them, and a fresh one and other files stay', async () => {
    const dir = fresh()
    await writeState(dir, state())
    const past = new Date(Date.now() - 301_000)
    const [old, young] = ['0', '1'].map((digit) => `server.json.${digit.repeat(16)}.tmp`) as [string, string]
    for (const name of [old, young, 'server.json.txt']) writeFileSync(join(dir, name), 'x')
    for (const name of [old, 'server.json.txt', 'server.json']) utimesSync(join(dir, name), past, past)
    await sweepState(dir)
    expect(readdirSync(dir).sort()).toEqual(['server.json', young, 'server.json.txt'].sort())
  })

  it('is ignored when its process is gone', async () => {
    const dir = fresh()
    await writeState(dir, state({ pid: await deadPid() }))
    expect(await readState(dir)).toBeUndefined()
  })

  it.runIf(posix)('is ignored when another user owns it or can read it, and the next server replaces it', async () => {
    const dir = fresh()
    await writeState(dir, state({ instance: 'c'.repeat(32) }))
    const file = join(dir, 'server.json')
    for (const open of [0o644, 0o640, 0o604, 0o620, 0o606]) {
      chmodSync(file, open)
      expect(await readState(dir), open.toString(8)).toBeUndefined()
    }
    await writeState(dir, state())
    expect(mode(file)).toBe(0o600)
    expect(await readState(dir)).toEqual(state())
    asAnotherUser()
    expect(await readState(dir)).toBeUndefined()
  })

  it('is ignored as a link, and a write replaces the link and not what it points to', async () => {
    const dir = fresh()
    mkdirSync(dir)
    const target = fresh('target')
    const file = join(dir, 'server.json')
    writeFileSync(target, JSON.stringify(state()), { mode: 0o600 })
    symlinkSync(target, file)
    expect(await readState(dir)).toBeUndefined()
    await writeState(dir, state({ port: 1 }))
    expect(lstatSync(file).isSymbolicLink()).toBe(false)
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual(state())
    rmSync(file)
    linkSync(target, file)
    expect(await readState(dir)).toBeUndefined()
  })

  it('is ignored when any field has another form', async () => {
    const dir = fresh()
    await writeState(dir, state())
    const bad: unknown[] = [
      null,
      [],
      'text',
      { ...state(), port: 0 },
      { ...state(), port: 65_536 },
      { ...state(), port: '4173' },
      { ...state(), instance: 'x' },
      { ...state(), instance: undefined },
      { ...state(), pid: 0 },
      { ...state(), pid: -1 },
      { ...state(), pid: 1.5 },
      { ...state(), version: '1\u001b[31m' },
      { ...state(), version: 3 },
      { ...state(), stopKey: 'B'.repeat(32) },
      { ...state(), background: 'yes' },
      { ...state(), startedAt: 'today' },
      { ...state(), startedAt: '2026-12-02' },
      { ...state(), startedAt: '2026-99-02T10:00:00.000Z' },
      { ...state(), startedAt: '2026-12-02T10:00:00.000Z\n' },
      { ...state(), startedAt: '2 Dec 2026 (\u001b[31m) 10:00' },
    ]
    for (const value of bad) {
      writeFileSync(join(dir, 'server.json'), JSON.stringify(value), { mode: 0o600 })
      expect(await readState(dir), JSON.stringify(value)).toBeUndefined()
    }
    writeFileSync(join(dir, 'server.json'), 'not json')
    expect(await readState(dir)).toBeUndefined()
    writeFileSync(join(dir, 'server.json'), JSON.stringify(state()) + ' '.repeat(5000))
    expect(await readState(dir)).toBeUndefined()
  })

  it('is cleared only by the instance it names', async () => {
    const dir = fresh()
    await writeState(dir, state())
    await clearState(dir, 'f'.repeat(32))
    expect(await readState(dir)).toEqual(state())
    await clearState(dir, state().instance)
    expect(existsSync(join(dir, 'server.json'))).toBe(false)
    await clearState(dir, state().instance)
  })
})

describe('the version', () => {
  it('comes from the package.json beside the server, and is "unknown" without a good one', async () => {
    const dir = fresh('version')
    mkdirSync(dir)
    expect(await versionIn(dir)).toBe('unknown')
    for (const [text, version] of [
      ['{"version":"0.3.0-rc.1"}', '0.3.0-rc.1'],
      ['{"version":"1\\u001b[2J"}', 'unknown'],
      ['{"version":3}', 'unknown'],
      ['null', 'unknown'],
      ['{', 'unknown'],
    ] as const) {
      writeFileSync(join(dir, 'package.json'), text)
      expect(await versionIn(dir), text).toBe(version)
    }
  })
})

describe('the right to stop', () => {
  it('needs the key, and no header that a browser adds', () => {
    const key = 'b'.repeat(32)
    expect(mayStop({ headers: { 'x-anatomy-stop': key } }, key)).toBe(true)
    expect(mayStop({ headers: {} }, key)).toBe(false)
    for (const sent of ['', 'b'.repeat(31), 'c'.repeat(32), `${key} `]) expect(mayStop({ headers: { 'x-anatomy-stop': sent } }, key)).toBe(false)
    expect(mayStop({ headers: { 'x-anatomy-stop': [key] } }, key)).toBe(false)
    for (const origin of ['http://127.0.0.1:4173', 'https://evil.example', 'null', ''])
      expect(mayStop({ headers: { 'x-anatomy-stop': key, origin } }, key)).toBe(false)
    for (const site of ['same-origin', 'none', 'cross-site', ''])
      expect(mayStop({ headers: { 'x-anatomy-stop': key, 'sec-fetch-site': site } }, key)).toBe(false)
  })
})

describe('the log of a background server', () => {
  it('is for this user only, grows, and starts again above 1 MB', () => {
    const dir = fresh()
    mkdirSync(dir)
    const file = join(dir, 'server.log')
    logError(dir, 'first')
    logError(dir, 'second')
    expect(readFileSync(file, 'utf8')).toMatch(/^\S+ first\n\S+ second\n$/)
    if (posix) expect(mode(file)).toBe(0o600)
    writeFileSync(file, 'x'.repeat(1_000_001))
    logError(dir, 'third')
    expect(readFileSync(file, 'utf8')).toMatch(/^\d{4}-\S{1,30} third\n$/)
    expect(statSync(file).size).toBeLessThan(100)
  })

  it('takes no entry that is larger than its limit', () => {
    const dir = fresh()
    mkdirSync(dir)
    logError(dir, 'ü'.repeat(1_000_000))
    const { size } = statSync(join(dir, 'server.log'))
    expect(size).toBeGreaterThan(900_000)
    expect(size).toBeLessThanOrEqual(1_000_000)
    expect(readFileSync(join(dir, 'server.log'), 'utf8').endsWith('\n')).toBe(true)
  })

  it.runIf(posix)('is closed to other users again when it was open', () => {
    const dir = fresh()
    mkdirSync(dir)
    const file = join(dir, 'server.log')
    writeFileSync(file, '')
    chmodSync(file, 0o666)
    logError(dir, 'text')
    expect(mode(file)).toBe(0o600)
  })

  it('is never written through a hard link, or into a file of another user', () => {
    const dir = fresh()
    mkdirSync(dir)
    const target = fresh('target')
    writeFileSync(target, 'kept')
    linkSync(target, join(dir, 'server.log'))
    logError(dir, 'text')
    expect(readFileSync(target, 'utf8')).toBe('kept')
    if (!posix) return
    rmSync(target)
    asAnotherUser()
    logError(dir, 'text')
    expect(readFileSync(join(dir, 'server.log'), 'utf8')).toBe('kept')
  })

  it('is never written through a link, and a log that cannot be written stops nothing', () => {
    const dir = fresh()
    mkdirSync(dir)
    const target = fresh('target')
    writeFileSync(target, 'kept')
    symlinkSync(target, join(dir, 'server.log'))
    logError(dir, 'text')
    expect(readFileSync(target, 'utf8')).toBe('kept')
    logError(join(dir, 'missing'), 'text')
  })
})

describe('serve.mjs', () => {
  const PAGE = '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="connect-src &#39;none&#39;"></head><body></body></html>'
  const FILES = ['serve.mjs', 'bridge.mjs', 'home.mjs', 'tickets.mjs', 'lifecycle.mjs', 'copies.mjs']

  function stage(files = FILES): string {
    const folder = fresh('app')
    mkdirSync(join(folder, 'dist'), { recursive: true })
    writeFileSync(join(folder, 'dist', 'index.html'), PAGE)
    writeFileSync(join(folder, 'package.json'), '{"version":"9.9.9","type":"module"}')
    for (const file of files) cpSync(join(process.cwd(), 'scripts/release', file), join(folder, file))
    return folder
  }

  interface Running {
    url: string
    port: number
    home: string
    child: ChildProcess
    output: () => string
    exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
  }

  function launch(args: string[], homeDir: string, folder: string, messages = false) {
    const child = spawn(process.execPath, ['serve.mjs', ...args], {
      cwd: folder,
      env: { ...process.env, ANATOMY_HOME: homeDir },
      stdio: ['ignore', 'pipe', 'pipe', messages ? 'ipc' : 'ignore'],
    })
    running.add(child)
    let out = ''
    child.stdout!.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr!.on('data', (chunk: Buffer) => (out += chunk.toString()))
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
      child.once('close', (code, signal) => {
        running.delete(child)
        resolve({ code, signal })
      }),
    )
    return { child, exited, output: () => out }
  }

  /** Starts a server on a free port and waits for the line it prints, which comes after the state file is written. */
  async function start(args: string[] = [], homeDir = fresh(), folder = stage(), messages = false): Promise<Running> {
    const { child, exited, output } = launch(['0', ...args], homeDir, folder, messages)
    const url = await new Promise<string>((resolve, reject) => {
      const look = () => {
        const found = /http:\/\/127\.0\.0\.1:\d+(?=\n)/.exec(output())
        if (found) resolve(found[0])
      }
      child.stdout!.on('data', look)
      child.once('close', () => reject(new Error(`the server stopped: ${output()}`)))
    })
    return { url, port: Number(new URL(url).port), home: homeDir, child, exited, output }
  }

  /** A request with no header but the ones given, so it looks like the launcher and not like a browser. */
  function ask(port: number, method: string, path: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; instance: unknown; text: string }>((resolve, reject) => {
      request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers }, agent: false }, (res) => {
        let text = ''
        res.on('data', (chunk: Buffer) => (text += chunk.toString()))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, instance: res.headers['x-anatomy-instance'], text }))
      })
        .once('error', reject)
        .end()
    })
  }

  it('writes its state into a home that did not exist, names its instance in every answer, and stops on request', async () => {
    const server = await start(['--background'], join(fresh(), 'deep'))
    const written = await readState(server.home)
    expect(written).toEqual({
      port: server.port,
      instance: expect.stringMatching(/^[0-9a-f]{32}$/),
      pid: server.child.pid,
      version: '9.9.9',
      stopKey: expect.stringMatching(/^[0-9a-f]{32}$/),
      background: true,
      startedAt: expect.any(String),
    })
    const { instance, stopKey } = written!
    const answers = [
      await ask(server.port, 'GET', '/'),
      await ask(server.port, 'HEAD', '/'),
      await ask(server.port, 'GET', '/missing'),
      await ask(server.port, 'PUT', '/'),
      await ask(server.port, 'GET', '/__anatomy/bridge'),
      await ask(server.port, 'GET', '/__anatomy/stop'),
      await ask(server.port, 'GET', '/', { host: 'evil.example' }),
    ]
    expect(answers.map((a) => a.status)).toEqual([200, 200, 404, 405, 403, 405, 403])
    for (const answer of answers) {
      expect(answer.instance).toBe(instance)
      expect(answer.text).not.toContain(stopKey)
    }
    expect((await ask(server.port, 'POST', '/__anatomy/stop', { 'x-anatomy-stop': stopKey })).status).toBe(204)
    // At the answer the port is free and the state is gone, so a new server can start at once.
    expect(existsSync(join(server.home, 'server.json'))).toBe(false)
    await expect(ask(server.port, 'GET', '/')).rejects.toThrow(/ECONNREFUSED/)
    expect(await server.exited).toEqual({ code: 0, signal: null })
    expect(server.output()).not.toContain('Ctrl+C')
  })

  it('refuses a stop request with a wrong key, from a browser, or for another host, and keeps running', async () => {
    const server = await start(['--background'])
    const { stopKey } = (await readState(server.home))!
    const key = { 'x-anatomy-stop': stopKey }
    const stop = async (headers: Record<string, string>, path = '/__anatomy/stop') => (await ask(server.port, 'POST', path, headers)).status
    expect(await stop({})).toBe(403)
    expect(await stop({ 'x-anatomy-stop': 'c'.repeat(32) })).toBe(403)
    expect(await stop({ 'x-anatomy-stop': `${stopKey}, ${stopKey}` })).toBe(403)
    expect(await stop({ ...key, origin: server.url })).toBe(403)
    expect(await stop({ ...key, origin: 'https://evil.example' })).toBe(403)
    expect(await stop({ ...key, 'sec-fetch-site': 'same-origin' })).toBe(403)
    expect(await stop({ ...key, 'sec-fetch-site': 'none' })).toBe(403)
    expect(await stop({ ...key, host: `evil.example:${server.port}` })).toBe(403)
    expect(await stop(key, '/__anatomy/stop/')).toBe(405)
    expect(await stop({}, `/__anatomy/stop?x-anatomy-stop=${stopKey}`)).toBe(403)
    expect((await ask(server.port, 'GET', '/')).status).toBe(200)
    server.child.kill('SIGTERM')
    await server.exited
    expect(existsSync(join(server.home, 'server.json'))).toBe(!posix)
  })

  it('in a terminal prints what it printed before, refuses the stop request, and removes its state at Ctrl+C', async () => {
    const server = await start()
    const { stopKey, background } = (await readState(server.home))!
    expect(background).toBe(false)
    expect((await ask(server.port, 'POST', '/__anatomy/stop', { 'x-anatomy-stop': stopKey })).status).toBe(409)
    expect((await ask(server.port, 'GET', '/')).status).toBe(200)
    if (!posix) {
      server.child.kill()
      return
    }
    server.child.kill('SIGINT')
    expect(await server.exited).toEqual({ code: null, signal: 'SIGINT' })
    expect(server.output()).toBe(`Anatomy is running at ${server.url}\nPress Ctrl+C to stop.\n`)
    expect(existsSync(join(server.home, 'server.json'))).toBe(false)
  })

  it('exits with code 3 when the port is in use, and leaves the state of the running server', async () => {
    const server = await start(['--background'])
    const before = await readState(server.home)
    for (const args of [[], ['--background']]) {
      const second = launch([String(server.port), ...args], server.home, stage())
      expect((await second.exited).code).toBe(3)
      expect(second.output()).toContain(`Port ${server.port} is in use.`)
    }
    expect(await readState(server.home)).toEqual(before)
    expect(readFileSync(join(server.home, 'server.log'), 'utf8')).toContain(`Port ${server.port} is in use.`)
    server.child.kill()
    await server.exited
  })

  it('replaces the state of a server that is gone', async () => {
    const dir = fresh()
    await writeState(dir, state({ pid: await deadPid() }))
    const server = await start(['--background'], dir)
    expect((await readState(dir))?.port).toBe(server.port)
    server.child.kill()
    await server.exited
  })

  it('in a terminal on another port leaves the state of a running server', async () => {
    const server = await start(['--background'])
    const before = await readState(server.home)
    const second = await start([], server.home)
    expect(await readState(server.home)).toEqual(before)
    second.child.kill()
    await second.exited
    expect(await readState(server.home)).toEqual(before)
    server.child.kill()
    await server.exited
  })

  it('removes old tickets when it starts, and hands the bridge a store that claims a ticket once', async () => {
    const dir = fresh()
    const id = await ticketStore(dir).issue(scratch)
    const left = join(dir, `server.json.${'0'.repeat(16)}.tmp`)
    writeFileSync(left, '{}')
    utimesSync(left, new Date(0), new Date(0))
    const old = join(dir, 'tickets', `${'e'.repeat(32)}.json`)
    writeFileSync(old, '{}')
    utimesSync(old, new Date(0), new Date(0))
    // A bridge of its own, so the test holds whatever the real one does with the store.
    const folder = stage()
    writeFileSync(
      join(folder, 'bridge.mjs'),
      `export const isOwnHost = () => true
export const folderKey = () => ''
export const createBridge = ({ tickets }) => ({
  page: (html) => html,
  async handle(req, res) {
    if (!req.url.startsWith('/claim/')) return false
    res.end(String(await tickets.claim(req.url.slice('/claim/'.length))))
    return true
  },
})`,
    )
    const server = await start([], dir, folder)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(left)).toBe(false)
    expect((await ask(server.port, 'GET', `/claim/${id}`)).text).toBe(scratch)
    expect((await ask(server.port, 'GET', `/claim/${id}`)).text).toBe('undefined')
    server.child.kill()
    await server.exited
  })

  /** Replaces text of a staged file, and fails when the text is not there. */
  function edit(folder: string, file: string, from: string, to: string) {
    const text = readFileSync(join(folder, file), 'utf8')
    expect(text.split(from), from).toHaveLength(2)
    writeFileSync(join(folder, file), text.replace(from, to))
  }

  /** A bridge with two slow requests. Each one answers its head at once, so a test knows that it runs. */
  const SLOW_BRIDGE = `import { existsSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
export const isOwnHost = () => true
export const folderKey = () => ''
export const createBridge = () => ({
  page: (html) => html,
  async handle(req, res) {
    if (!['/save', '/never'].includes(req.url)) return false
    res.writeHead(200).flushHeaders()
    // The timer keeps the process alive, as a hung disk would.
    if (req.url === '/never') return new Promise(() => setInterval(() => undefined, 1000))
    let body = ''
    for await (const chunk of req) body += chunk
    writeFileSync('got', '')
    while (!existsSync('go')) await delay(5)
    // The client is gone by now. A server that does not wait for this request ends in this time.
    await delay(200)
    writeFileSync('saved', body)
    res.end()
    return true
  },
})`

  /** Sends a whole request, and leaves once the server has all of it. Resolves when the connection is closed. */
  async function leave(port: number, path: string, arrived: () => boolean) {
    await new Promise<void>((resolve) => {
      const req = request({ host: '127.0.0.1', port, method: 'PUT', path, agent: false })
      req.on('error', () => undefined)
      req.on('close', resolve)
      req.on('response', (res) => {
        res.on('error', () => undefined)
        void vi.waitUntil(arrived, { timeout: 10_000, interval: 5 }).then(() => req.destroy())
      })
      req.end('my note')
    })
  }

  for (const by of posix ? ['the stop request', 'SIGTERM'] : ['the stop request']) {
    it(`finishes a save before it stops by ${by}, also when the client is gone`, async () => {
      const folder = stage()
      writeFileSync(join(folder, 'bridge.mjs'), SLOW_BRIDGE)
      const server = await start(['--background'], fresh(), folder)
      const { stopKey } = (await readState(server.home))!
      await leave(server.port, '/save', () => existsSync(join(folder, 'got')))
      if (by === 'SIGTERM') {
        server.child.kill('SIGTERM')
        await vi.waitUntil(() => !existsSync(join(server.home, 'server.json')), { timeout: 10_000, interval: 5 })
      } else {
        expect((await ask(server.port, 'POST', '/__anatomy/stop', { 'x-anatomy-stop': stopKey })).status).toBe(204)
      }
      writeFileSync(join(folder, 'go'), '')
      expect(await server.exited).toEqual({ code: 0, signal: null })
      expect(existsSync(join(folder, 'saved')) && readFileSync(join(folder, 'saved'), 'utf8')).toBe('my note')
    })
  }

  it('lets a client that waits have its answer before it stops', async () => {
    const folder = stage()
    writeFileSync(join(folder, 'bridge.mjs'), SLOW_BRIDGE)
    const server = await start(['--background'], fresh(), folder)
    const { stopKey } = (await readState(server.home))!
    const answered = new Promise<void>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.port, method: 'PUT', path: '/save' }, (res) => {
        res.resume()
        res.once('end', resolve)
        res.once('error', reject)
        void ask(server.port, 'POST', '/__anatomy/stop', { 'x-anatomy-stop': stopKey }).then(() => {
          req.end(' note')
          writeFileSync(join(folder, 'go'), '')
        }, reject)
      })
      req.once('error', reject)
      req.write('my')
    })
    await answered
    expect((await server.exited).code).toBe(0)
    expect(readFileSync(join(folder, 'saved'), 'utf8')).toBe('my note')
  })

  it('stops after its time limit when a request never ends', async () => {
    const folder = stage()
    writeFileSync(join(folder, 'bridge.mjs'), SLOW_BRIDGE)
    edit(folder, 'serve.mjs', 'const STOP_LIMIT_MS = 3000', 'const STOP_LIMIT_MS = 100')
    const server = await start(['--background'], fresh(), folder)
    const { stopKey } = (await readState(server.home))!
    await leave(server.port, '/never', () => true)
    expect((await ask(server.port, 'POST', '/__anatomy/stop', { 'x-anatomy-stop': stopKey })).status).toBe(204)
    expect((await server.exited).code).toBe(0)
  })

  /** A server whose idle watch ticks when the test says so. `tick` resolves to the number of watches that ticked. */
  async function startWithTicks(args: string[]) {
    const folder = stage()
    writeFileSync(join(folder, 'bridge.mjs'), SLOW_BRIDGE)
    edit(folder, 'lifecycle.mjs', 'setInterval(', 'everyTick(')
    const file = join(folder, 'lifecycle.mjs')
    const ticker = `
const ticks = []
function everyTick(tick) { ticks.push(tick); return undefined }
process.on('message', () => { for (const tick of ticks) tick(); process.send(ticks.length) })
`
    writeFileSync(file, readFileSync(file, 'utf8') + ticker)
    const server = await start(args, fresh(), folder, true)
    const tick = async (count: number) => {
      let watches = -1
      for (let i = 0; i < count; i++) {
        const answer = new Promise<number>((resolve) => server.child.once('message', (value) => resolve(value as number)))
        server.child.send('tick')
        watches = await answer
      }
      return watches
    }
    return { ...server, folder, tick }
  }

  it('in the background stops after ten quiet ticks, and a request starts the count again', async () => {
    const server = await startWithTicks(['--background'])
    expect(await server.tick(9)).toBe(1)
    expect((await ask(server.port, 'GET', '/')).status).toBe(200)
    await server.tick(9)
    expect((await ask(server.port, 'GET', '/')).status).toBe(200)
    await server.tick(10)
    expect((await server.exited).code).toBe(0)
    expect(existsSync(join(server.home, 'server.json'))).toBe(false)
  })

  it('in the background does not stop while a save runs, also when the client is gone', async () => {
    const server = await startWithTicks(['--background'])
    await leave(server.port, '/save', () => existsSync(join(server.folder, 'got')))
    await server.tick(20)
    expect((await ask(server.port, 'GET', '/')).status).toBe(200)
    expect(existsSync(join(server.home, 'server.json'))).toBe(true)
    writeFileSync(join(server.folder, 'go'), '')
    await vi.waitUntil(() => existsSync(join(server.folder, 'saved')), { timeout: 10_000, interval: 5 })
    await server.tick(10)
    expect((await server.exited).code).toBe(0)
  })

  it('in a terminal has no idle watch', async () => {
    const server = await startWithTicks([])
    expect(await server.tick(1)).toBe(0)
    server.child.kill()
    await server.exited
  })

  it('in the background does not run when its state cannot be written, and says so in the log', async () => {
    const dir = fresh()
    mkdirSync(join(dir, 'server.json', 'in the way'), { recursive: true })
    const server = launch(['0', '--background'], dir, stage())
    expect((await server.exited).code).toBe(1)
    expect(server.output()).not.toContain('Anatomy is running')
    expect(readFileSync(join(dir, 'server.log'), 'utf8')).toContain('server.json')
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('in a terminal runs with no app data folder, and in the background does not run without one', async () => {
    const blocked = fresh('file')
    writeFileSync(blocked, 'not a folder')
    const server = await start([], blocked)
    expect((await ask(server.port, 'GET', '/')).status).toBe(200)
    server.child.kill()
    await server.exited
    expect(server.output()).toBe(`Anatomy is running at ${server.url}\nPress Ctrl+C to stop.\n`)
    const refused = launch(['0', '--background'], blocked, stage())
    expect((await refused.exited).code).toBe(1)
    expect(refused.output()).toContain(blocked)
    expect(refused.output()).not.toContain('ReferenceError')
    expect(readFileSync(blocked, 'utf8')).toBe('not a folder')
  })

  it('in a terminal runs with only the bridge beside it, as in the zip of 0.2.0, and then writes nothing', async () => {
    const dir = fresh()
    const server = await start([], dir, stage(['serve.mjs', 'bridge.mjs']))
    expect((await ask(server.port, 'GET', '/')).status).toBe(200)
    expect(existsSync(dir)).toBe(false)
    server.child.kill()
    await server.exited
  })

  it('refuses a port that is not a port, with or without --background', async () => {
    for (const args of [['x'], ['--background', '70000'], ['--foreground']]) {
      const server = launch(args, fresh(), stage())
      expect((await server.exited).code, args.join(' ')).toBe(1)
      expect(server.output()).toContain('is not a port.')
    }
  })
})
