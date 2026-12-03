// Installs a release tarball into a temporary folder and uses the command the way a person does, without a browser.
// The release workflow and the workflow for macOS and Windows run it. It is not part of a release.
//
//   node scripts/release/smoke.mjs [release/anatomy.tgz]
import { strict as assert } from 'node:assert'
import { execSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

const tarball = resolve(process.argv[2] ?? 'release/anatomy.tgz')
const isWindows = process.platform === 'win32'
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'anatomy-smoke-')))
const prefix = join(scratch, 'prefix')
const home = join(scratch, 'home')
const project = join(scratch, 'Ünser Laden 店')
const BOARD = '{ "name": "a board of the smoke" }\n'

const port = await new Promise((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const free = server.address().port
    server.close(() => done(free))
  })
})

const env = { ...process.env, ANATOMY_HOME: home, ANATOMY_PORT: String(port), npm_config_prefix: prefix, npm_config_update_notifier: 'false' }
// Windows spells it `Path`, and a copy of the environment knows only one spelling.
const PATH = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
env[PATH] = `${isWindows ? prefix : join(prefix, 'bin')}${delimiter}${env[PATH]}`

/** Every command line is fixed text, because npm and its commands are scripts that need a shell on Windows. */
const run = (line, cwd) => execSync(line, { cwd, env, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'inherit'] })

/** A request of the page to the bridge. */
async function ask(path, token, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/__anatomy/bridge${path}`, { ...options, headers: { 'x-anatomy-bridge': token } })
  return { status: response.status, text: await response.text() }
}
const post = (path, token, body) => ask(path, token, { method: 'POST', body: JSON.stringify(body) })

try {
  for (const folder of [prefix, join(project, '.anatomy'), join(project, 'src')]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(project, '.anatomy', 'board.json'), BOARD)
  copyFileSync(tarball, join(scratch, 'anatomy.tgz'))
  // Offline: the tarball is everything that the install needs.
  run('npm install -g --offline --no-audit --no-fund ./anatomy.tgz', scratch)

  const printed = run('anatomy --no-open', join(project, 'src'))
  console.log(printed)
  const [, address, ticket] = /^(http:\/\/127\.0\.0\.1:\d+\/)#open=([0-9a-f]{32})\r?$/m.exec(printed) ?? []
  assert.equal(address, `http://127.0.0.1:${port}/`)

  const page = await (await fetch(address)).text()
  assert.match(page, /<title>Anatomy<\/title>/)
  const [, token] = /<meta name="anatomy-bridge" content="([0-9a-f]{64})">/.exec(page) ?? []
  const claimed = await post('/ticket', token, { ticket })
  assert.equal(claimed.status, 200, claimed.text)
  const { path } = JSON.parse(claimed.text)
  assert.equal(path, project)
  assert.equal((await post('/ticket', token, { ticket })).status, 404)
  const opened = await post('/open', token, { path })
  assert.equal(opened.status, 200, opened.text)
  const board = await ask(`/file?root=${JSON.parse(opened.text).root}&name=board.json`, token)
  assert.deepEqual(board, { status: 200, text: BOARD })

  assert.match(run('anatomy status', project), new RegExp(`^Anatomy is running at http://127\\.0\\.0\\.1:${port}\\.\\r?\\nIts files are in `))
  assert.match(run('anatomy stop', project), /^Anatomy stopped\.\r?\n$/)
  assert.match(run('anatomy status', project), /^Anatomy is not running\.\r?\n$/)
  assert.deepEqual(readdirSync(join(project, '.anatomy')), ['board.json'])
  console.log('The tarball installs, starts, hands over the folder, and stops.')
} finally {
  // A run that failed in the middle leaves no server.
  try {
    run('anatomy stop', scratch)
  } catch {
    // There is no command to stop it with.
  }
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 })
}
