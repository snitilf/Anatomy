import { execFileSync, spawn } from 'node:child_process'
import { request } from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = process.cwd()
/** The text of a file of the repository. A missing file reads as a marker, so the test that needs it fails by itself and the others still run. */
const text = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : `MISSING FILE ${path}`)
const json = (path: string) => JSON.parse(text(path)) as Record<string, unknown>

const pkg = json('package.json') as { version: string; scripts: Record<string, string> }
const lock = json('package-lock.json') as { version: string; packages: Record<string, { version?: string }> }
const release = text('.github/workflows/release.yml')
const ci = text('.github/workflows/ci.yml')

/** Every `uses:` line of a workflow, without its indentation. */
const usesOf = (workflow: string) => [...workflow.matchAll(/^\s*-?\s*uses:\s*(\S.*)$/gm)].map((m) => (m[1] ?? '').trim())

describe('the files of a release', () => {
  it('exist', () => {
    const files = [
      `docs/release-notes/${pkg.version}.md`,
      'docs/release-checklist.md',
      'scripts/package-release.ts',
      'scripts/release/serve.mjs',
      'scripts/release/bridge.mjs',
      'scripts/release/launch.mjs',
      'scripts/release/home.mjs',
      'scripts/release/tickets.mjs',
      'scripts/release/lifecycle.mjs',
      'scripts/release/smoke.mjs',
      'scripts/release/README-run.txt',
      'docs/command.md',
    ]
    expect(files.filter((file) => !existsSync(join(root, file)))).toEqual([])
  })
})

describe('the version', () => {
  it('is 0.2.0 in package.json and in the lock file', () => {
    expect(pkg.version).toBe('0.2.0')
    expect(lock.version).toBe(pkg.version)
    expect(lock.packages['']?.version).toBe(pkg.version)
  })

  it('has release notes in plain language, with no em dash', () => {
    const notes = text(`docs/release-notes/${pkg.version}.md`)
    expect(notes.startsWith('# ')).toBe(true)
    expect(notes).toContain('node serve.mjs')
    expect(notes).not.toContain('\u2014')
  })
})

describe('the release workflow', () => {
  it('starts on a version tag only, and writes to the release and nothing else', () => {
    expect(release).toMatch(/tags:\s*\['v\*'\]/)
    expect(release).toMatch(/permissions:\s*\n\s*contents: write\s*\n/)
    expect(release.match(/^\s*[a-z-]+: (?:write|read)$/gm)).toHaveLength(1)
  })

  it('uses only the action versions that the CI workflow pins, by commit', () => {
    const used = usesOf(release).filter((line) => !line.startsWith('./'))
    expect(used.length).toBeGreaterThan(2)
    const pinned = new Set(usesOf(ci))
    for (const line of used) {
      expect(line, 'a release action must be pinned by a full commit hash').toMatch(/@[0-9a-f]{40}\s+#/)
      expect(pinned.has(line), `${line} is not pinned in ci.yml`).toBe(true)
    }
  })

  it('runs on Node 24 and holds every gate that CI holds, by running the CI workflow itself', () => {
    expect(release).toContain('node-version: 24')
    // The release calls ci.yml, so it runs the same checks, shards, and browser tests as a pull request and cannot drift from it.
    expect(ci).toMatch(/^ {2}workflow_call:$/m)
    expect(release).toMatch(/^ {2}ci:\n {4}needs: tag\n {4}uses: \.\/\.github\/workflows\/ci\.yml$/m)
    expect(release).toMatch(/^ {2}release:\n {4}needs: ci$/m)
    for (const step of ['npm ci', 'npm run build']) expect(release.slice(release.indexOf('\n  release:\n')), step).toContain(step)
  })

  it('refuses a tag that is not the version in package.json', () => {
    expect(release).toMatch(/GITHUB_REF_NAME/)
    expect(release).toMatch(/package\.json/)
    expect(release.indexOf('package.json')).toBeLessThan(release.indexOf('uses: ./.github/workflows/ci.yml'))
  })

  it('packages with the repository script, and publishes the notes file, not generated notes', () => {
    expect(release).toContain('scripts/package-release.ts')
    expect(release).toContain('--notes-file')
    expect(release).toContain('docs/release-notes/')
    expect(release).not.toContain('--generate-notes')
    expect(release).not.toMatch(/python/i)
  })

  it('installs the tarball and runs the smoke before it publishes the zip and the tarball under both names', () => {
    const smoke = release.indexOf('node scripts/release/smoke.mjs "release/anatomy-$version.tgz"')
    const create = release.indexOf('gh release create')
    expect(smoke).toBeGreaterThan(release.indexOf('node scripts/package-release.ts'))
    expect(create).toBeGreaterThan(smoke)
    for (const file of ['"anatomy-$version.zip"', '"release/anatomy-$version.tgz"', 'release/anatomy.tgz']) expect(release.slice(create), file).toContain(file)
  })
})

/** The line never changes, so it can stand in any document. */
const INSTALL = 'npm install -g https://github.com/snitilf/anatomy/releases/latest/download/anatomy.tgz'

describe('the documents of the command', () => {
  it('have the install line', () => {
    for (const file of ['README.md', 'docs/command.md']) expect(text(file), file).toContain(INSTALL)
    expect(text('docs/command.md')).not.toContain('\u2014')
  })

  it('do not name the settings that only the tests use', () => {
    for (const file of ['README.md', 'docs/command.md', 'scripts/release/README-run.txt']) expect(text(file), file).not.toMatch(/ANATOMY_(?:PORT|HOME)/)
  })
})

describe('the run instructions in the zip', () => {
  const instructions = text('scripts/release/README-run.txt')

  it('start the app with Node and never with Python', () => {
    expect(instructions).not.toMatch(/python/i)
    expect(instructions).toContain('node serve.mjs')
    expect(instructions).toContain('http://127.0.0.1:4173')
    expect(instructions).not.toContain('\u2014')
  })

  it('name the command and the line that installs it', () => {
    expect(instructions).toContain(INSTALL)
    expect(instructions).toMatch(/run anatomy in your project folder/i)
  })

  it('say how a folder opens, without naming a browser', () => {
    expect(instructions).toMatch(/folder picker/)
    expect(instructions).toMatch(/paste the path/)
    expect(instructions).not.toMatch(/Chrome|Edge|Safari|Firefox|Brave/)
  })
})

describe('the release checklist', () => {
  it('has the folder picker check as boxes to tick', () => {
    const checklist = text('docs/release-checklist.md')
    expect(checklist).toMatch(/folder picker/i)
    expect(checklist.match(/^- \[ \] /gm)?.length ?? 0).toBeGreaterThanOrEqual(6)
    expect(checklist).not.toContain('\u2014')
  })
})

const scratch = mkdtempSync(join(tmpdir(), 'anatomy-release-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** The page of a fake build: a head, and the policy that the real build writes (its quotes are escaped as the build writes them). */
const PAGE =
  '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;; connect-src &#39;none&#39;"><title>Anatomy</title></head><body></body></html>'

/** A build folder with a page, an asset in a folder, and a file that sits outside it. */
function fakeBuild(parent: string) {
  mkdirSync(join(parent, 'dist', 'assets'), { recursive: true })
  writeFileSync(join(parent, 'dist', 'index.html'), PAGE)
  writeFileSync(join(parent, 'dist', 'assets', 'app.js'), 'export {}')
  writeFileSync(join(parent, 'dist', 'assets', 'font.woff2'), 'font')
  writeFileSync(join(parent, 'dist', 'manifest.webmanifest'), '{}')
  writeFileSync(join(parent, 'secret.txt'), 'outside the build')
}

/** Everything in the folder of a release. */
const FOLDER = ['README-run.txt', 'bridge.mjs', 'dist', 'home.mjs', 'launch.mjs', 'lifecycle.mjs', 'package.json', 'serve.mjs', 'tickets.mjs']

describe('scripts/package-release.ts', () => {
  const run = (dist: string, out: string) =>
    execFileSync(process.execPath, [join(root, 'scripts/package-release.ts'), '--dist', dist, '--out', out], { encoding: 'utf8', cwd: scratch, stdio: 'pipe' })

  it('puts the build, the server with its bridge, and the instructions in one folder named for the version', () => {
    const base = join(scratch, 'package')
    fakeBuild(base)
    run(join(base, 'dist'), join(base, 'out'))
    const folder = join(base, 'out', `anatomy-${pkg.version}`)
    expect(existsSync(join(folder, 'dist', 'index.html'))).toBe(true)
    expect(existsSync(join(folder, 'dist', 'assets', 'app.js'))).toBe(true)
    expect(readFileSync(join(folder, 'serve.mjs'), 'utf8')).toBe(text('scripts/release/serve.mjs'))
    expect(readFileSync(join(folder, 'bridge.mjs'), 'utf8')).toBe(text('scripts/release/bridge.mjs'))
    expect(readFileSync(join(folder, 'README-run.txt'), 'utf8')).toBe(text('scripts/release/README-run.txt'))
  })

  it('adds the command, the files it needs, and a package.json with exactly the fields of an install', () => {
    const base = join(scratch, 'command')
    fakeBuild(base)
    run(join(base, 'dist'), join(base, 'out'))
    const folder = join(base, 'out', `anatomy-${pkg.version}`)
    for (const file of ['launch.mjs', 'home.mjs', 'tickets.mjs', 'lifecycle.mjs']) {
      expect(readFileSync(join(folder, file), 'utf8'), file).toBe(text(`scripts/release/${file}`))
    }
    expect(JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))).toEqual({
      name: '@snitilf/anatomy',
      version: pkg.version,
      type: 'module',
      bin: { anatomy: 'launch.mjs' },
      engines: { node: '>=24' },
    })
    expect(readdirSync(folder).sort()).toEqual(FOLDER)
  })

  it('packs that folder, and nothing else, as one tarball under two names', () => {
    const base = join(scratch, 'tarball')
    fakeBuild(base)
    run(join(base, 'dist'), join(base, 'out'))
    const out = join(base, 'out')
    expect(readdirSync(out).sort()).toEqual([`anatomy-${pkg.version}`, `anatomy-${pkg.version}.tgz`, 'anatomy.tgz'])
    expect(readFileSync(join(out, 'anatomy.tgz')).equals(readFileSync(join(out, `anatomy-${pkg.version}.tgz`)))).toBe(true)
    const names = execFileSync('tar', ['-tzf', 'anatomy.tgz'], { cwd: out, encoding: 'utf8' }).trim().split(/\r?\n/)
    const files = ['dist/assets/app.js', 'dist/assets/font.woff2', 'dist/index.html', 'dist/manifest.webmanifest', ...FOLDER.filter((name) => name !== 'dist')]
    expect(names.sort()).toEqual(files.map((name) => `package/${name}`).sort())
  })

  it('replaces an older folder, so a stale file never reaches the zip', () => {
    const base = join(scratch, 'again')
    fakeBuild(base)
    run(join(base, 'dist'), join(base, 'out'))
    writeFileSync(join(base, 'out', `anatomy-${pkg.version}`, 'dist', 'stale.js'), 'old')
    run(join(base, 'dist'), join(base, 'out'))
    expect(existsSync(join(base, 'out', `anatomy-${pkg.version}`, 'dist', 'stale.js'))).toBe(false)
  })

  it('fails with a clear message when the build is missing', () => {
    expect(() => run(join(scratch, 'nothing-here'), join(scratch, 'out2'))).toThrow(/npm run build/)
  })
})

/** The files of the server, and an app data folder of its own for every server that a test starts. */
const SERVER = ['serve.mjs', 'bridge.mjs', 'home.mjs', 'tickets.mjs', 'lifecycle.mjs']
const env = { ...process.env, ANATOMY_HOME: join(scratch, 'home') }

describe('scripts/release/serve.mjs', () => {
  const base = join(scratch, 'serve')
  beforeAll(() => {
    fakeBuild(base)
    for (const file of SERVER) {
      if (existsSync(join(root, 'scripts/release', file))) cpSync(join(root, 'scripts/release', file), join(base, file))
    }
  })

  /** Starts the server the way the instructions do, on a free port, and waits for the address it prints. */
  async function start() {
    const child = spawn(process.execPath, ['serve.mjs', '0'], { cwd: base, env })
    let out = ''
    let problem = ''
    child.stderr.on('data', (chunk: Buffer) => (problem += chunk.toString()))
    const url = await new Promise<string>((resolve, reject) => {
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString()
        const found = /http:\/\/127\.0\.0\.1:\d+/.exec(out)
        if (found) resolve(found[0])
      })
      child.once('error', reject)
      child.once('exit', () => reject(new Error(`the server stopped: ${out}${problem}`)))
    })
    return { url, stop: () => void child.kill() }
  }

  it('serves the page, a script, a font, and the install manifest with their types, on the loopback address', async () => {
    const server = await start()
    try {
      const page = await fetch(`${server.url}/`)
      expect(page.status).toBe(200)
      expect(page.headers.get('content-type')).toContain('text/html')
      expect(await page.text()).toContain('<title>Anatomy</title>')
      expect((await fetch(`${server.url}/assets/app.js`)).headers.get('content-type')).toContain('text/javascript')
      expect((await fetch(`${server.url}/assets/font.woff2`)).headers.get('content-type')).toBe('font/woff2')
      expect((await fetch(`${server.url}/manifest.webmanifest`)).headers.get('content-type')).toBe('application/manifest+json')
    } finally {
      server.stop()
    }
  })

  it('serves the page with the token of the bridge and a policy that lets it call its own server, and the file on disk keeps connect-src none', async () => {
    const server = await start()
    try {
      const page = await fetch(`${server.url}/`)
      const html = await page.text()
      expect(html.match(/<meta name="anatomy-bridge" content="[0-9a-f]{64}">/g)).toHaveLength(1)
      expect(html).toContain('connect-src &#39;self&#39;')
      expect(html).not.toContain('&#39;none&#39;; ')
      expect(page.headers.get('x-frame-options')).toBe('DENY')
      expect(page.headers.get('cache-control')).toBe('no-store')
      // The same file asked for by its own name is the same page, and no other file carries the token.
      expect(await (await fetch(`${server.url}/index.html`)).text()).toContain('anatomy-bridge')
      expect(await (await fetch(`${server.url}/assets/app.js`)).text()).toBe('export {}')
      // The build on disk is never changed.
      const disk = readFileSync(join(base, 'dist', 'index.html'), 'utf8')
      expect(disk).toBe(PAGE)
      expect(disk).toContain('&#39;none&#39;')
      expect(disk).not.toContain('anatomy-bridge')
    } finally {
      server.stop()
    }
  })

  it('answers the bridge with the token of the page it served, and refuses the bridge without it', async () => {
    const server = await start()
    try {
      const token = /name="anatomy-bridge" content="([0-9a-f]{64})"/.exec(await (await fetch(`${server.url}/`)).text())?.[1]
      expect(token).toBeDefined()
      expect((await fetch(`${server.url}/__anatomy/bridge`)).status).toBe(403)
      expect((await fetch(`${server.url}/__anatomy/bridge`, { headers: { 'x-anatomy-bridge': 'wrong' } })).status).toBe(403)
      expect((await fetch(`${server.url}/__anatomy/bridge`, { headers: { 'x-anatomy-bridge': token as string } })).status).toBe(204)
      // The bridge answers before the method check of the file server.
      expect((await fetch(`${server.url}/__anatomy/bridge`, { method: 'OPTIONS' })).status).toBe(405)
    } finally {
      server.stop()
    }
  })

  it('serves nothing to another host name, so a page that rebinds its name to 127.0.0.1 never reads the token', async () => {
    const server = await start()
    const { port } = new URL(server.url)
    const get = (host: string, path = '/') =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        request({ host: '127.0.0.1', port, path, headers: { host }, setHost: false }, (res) => {
          let body = ''
          res.on('data', (chunk: Buffer) => (body += chunk.toString()))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        })
          .once('error', reject)
          .end()
      })
    try {
      for (const host of [`evil.example:${port}`, `localhost.:${port}`, `[::1]:${port}`, `127.0.0.1:${Number(port) + 1}`, '127.0.0.1']) {
        for (const path of ['/', '/index.html', '/assets/app.js']) {
          const reply = await get(host, path)
          expect(reply.status, `${host} ${path}`).toBe(403)
          expect(reply.body).not.toContain('anatomy-bridge')
        }
      }
      expect((await get(`localhost:${port}`)).body).toContain('anatomy-bridge')
      expect((await get(`127.0.0.1:${port}`)).body).toContain('anatomy-bridge')
    } finally {
      server.stop()
    }
  })

  it('does not serve a page that cannot take the token', async () => {
    const broken = join(scratch, 'broken')
    mkdirSync(join(broken, 'dist'), { recursive: true })
    writeFileSync(
      join(broken, 'dist', 'index.html'),
      '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><meta http-equiv="Content-Security-Policy" content="connect-src https://x.example"></head></html>',
    )
    for (const file of SERVER) cpSync(join(root, 'scripts/release', file), join(broken, file))
    const child = spawn(process.execPath, ['serve.mjs', '0'], { cwd: broken, env })
    let out = ''
    const url = await new Promise<string>((resolve, reject) => {
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString()
        const found = /http:\/\/127\.0\.0\.1:\d+/.exec(out)
        if (found) resolve(found[0])
      })
      child.once('exit', () => reject(new Error(`the server stopped: ${out}`)))
    })
    try {
      expect((await fetch(`${url}/`)).status).toBe(500)
    } finally {
      child.kill()
    }
  })

  it('listens on the loopback address only, so another address of this computer is refused', async () => {
    const server = await start()
    try {
      const { port } = new URL(server.url)
      const others = Object.values(networkInterfaces())
        .flat()
        .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
      // The IPv6 loopback address is another address too: a server bound to 127.0.0.1 only does not answer there. This holds on every computer.
      await expect(fetch(`http://[::1]:${port}/`, { signal: AbortSignal.timeout(3000) })).rejects.toThrow()
      for (const entry of others) {
        await expect(fetch(`http://${entry?.address}:${port}/`, { signal: AbortSignal.timeout(3000) })).rejects.toThrow()
      }
      expect(text('scripts/release/serve.mjs')).toContain("const HOST = '127.0.0.1'")
    } finally {
      server.stop()
    }
  })

  it('answers 404 for a path that a URL parser would read as another host', async () => {
    const server = await start()
    // `fetch` would rewrite these paths, so they go out raw, as a browser or a script could send them.
    const status = (path: string) =>
      new Promise<number>((resolve, reject) => {
        const { hostname, port } = new URL(server.url)
        request({ host: hostname, port, path }, (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
          .once('error', reject)
          .end()
      })
    try {
      for (const path of ['//evil/index.html', '/\\evil', '/%2e%2e/index.html', '/%2e%2e%2findex.html']) {
        expect(await status(path), path).toBe(404)
      }
    } finally {
      server.stop()
    }
  })

  it('answers 404 for a missing file and for a path that leaves the build folder', async () => {
    const server = await start()
    try {
      expect((await fetch(`${server.url}/nothing.js`)).status).toBe(404)
      // `fetch` would tidy a plain `..`, so these go through as encoded text.
      for (const path of ['/%2e%2e/secret.txt', '/assets/%2e%2e/%2e%2e/secret.txt', '/..%5csecret.txt', '/a%00b', '/%E0%A4%A']) {
        const response = await fetch(`${server.url}${path}`)
        expect(response.status, path).toBe(404)
        expect(await response.text(), path).not.toContain('outside the build')
      }
    } finally {
      server.stop()
    }
  })

  it('refuses a method that changes anything', async () => {
    const server = await start()
    try {
      expect((await fetch(`${server.url}/`, { method: 'POST', body: 'x' })).status).toBe(405)
    } finally {
      server.stop()
    }
  })
})
