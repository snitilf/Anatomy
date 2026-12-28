// Serves a built website on the loopback interface under /Anatomy/, the way GitHub Pages serves it.
//
//   npm run build:site && node scripts/serve-site.ts [--dir dist-site] [--port 4180]
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { serveUnderSubpath } from './test/subpathServer.ts'

const { values } = parseArgs({ options: { dir: { type: 'string', default: 'dist-site' }, port: { type: 'string', default: '4180' } } })
const served = await serveUnderSubpath(resolve(import.meta.dirname, '..', values.dir), '/Anatomy/', Number(values.port))
console.log(`http://127.0.0.1:${served.address.port}/Anatomy/`)
