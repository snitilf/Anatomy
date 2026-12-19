import { execSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

// Stages the folder of a release: the build, the server with its bridge, the command, and the run instructions.
// The release workflow zips the folder that this prints. The tarball beside it holds the same folder, for `npm install -g`.
// Run `npm run build` first.
//
//   node scripts/package-release.ts [--dist dist] [--out release]
const { values } = parseArgs({ options: { dist: { type: 'string', default: 'dist' }, out: { type: 'string', default: 'release' } } })

/** Every file of `scripts/release` that a release holds. */
const FILES = ['serve.mjs', 'bridge.mjs', 'launch.mjs', 'home.mjs', 'tickets.mjs', 'lifecycle.mjs', 'copies.mjs', 'README-run.txt']

const root = resolve(import.meta.dirname, '..')
const { version, engines } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string; engines: { node: string } }
const dist = resolve(values.dist)
const out = resolve(values.out)

if (!existsSync(join(dist, 'index.html'))) {
  console.error(`There is no build in ${dist}. Run: npm run build`)
  process.exit(1)
}

const folder = join(out, `anatomy-${version}`)
rmSync(folder, { recursive: true, force: true })
mkdirSync(folder, { recursive: true })
cpSync(dist, join(folder, 'dist'), { recursive: true })
for (const file of FILES) cpSync(join(root, 'scripts/release', file), join(folder, file))
// The notices of what the app bundles are in `dist/`, and this is the notice of Anatomy itself.
cpSync(join(root, 'LICENSE'), join(folder, 'LICENSE'))

// The scope keeps the name apart from every package of the public registry, where this is never published.
// With no scripts and no dependencies, the install builds nothing and downloads nothing more.
const pkg = { name: '@snitilf/anatomy', version, type: 'module', bin: { anatomy: 'launch.mjs' }, engines }
writeFileSync(join(folder, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)

// One fixed command line, because npm is a script that needs a shell on Windows. npm must not ask the registry for its own updates.
execSync('npm pack --silent --ignore-scripts --pack-destination ..', {
  cwd: folder,
  stdio: 'pipe',
  env: { ...process.env, npm_config_update_notifier: 'false', npm_config_offline: 'true' },
})
const tarball = join(out, `anatomy-${version}.tgz`)
renameSync(join(out, `snitilf-anatomy-${version}.tgz`), tarball)
cpSync(tarball, join(out, 'anatomy.tgz'))
console.log(folder)
