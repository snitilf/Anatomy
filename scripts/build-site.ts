// Builds the website that the Pages workflow publishes: the page of `site/`, and the normal build of the app in demo/.
//
//   npm run build:site                      writes dist-site/
//   npm run build:site -- --out <folder>    writes somewhere else
//
// To look at it, serve the folder under /Anatomy/ with `node scripts/serve-site.ts`.
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { build } from 'vite'

const { values } = parseArgs({ options: { out: { type: 'string', default: 'dist-site' } } })
const root = resolve(import.meta.dirname, '..')
const out = resolve(root, values.out)

// The page first, which empties the folder, and then the app into it.
await build({ configFile: join(root, 'vite.site.config.ts'), logLevel: 'warn', build: { outDir: out, emptyOutDir: true } })
await build({ configFile: join(root, 'vite.config.ts'), root, logLevel: 'warn', build: { outDir: join(out, 'demo'), emptyOutDir: true } })
console.log(`The website is in ${out}`)
