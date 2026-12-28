import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * The app chooses by feature and never by the name of a browser (ADR 0008), and no text names one.
 * This scans the product source and the bundled example board for a browser name or a user-agent read.
 * `Edge` is also the name of a graph type in the code, so it counts only as `Microsoft Edge` or next to another browser name.
 */
const ROOT = resolve(process.cwd(), 'src')
const NAMES = /\b(?:Chrome|Chromium|Safari|Firefox|Brave|WebKit|Gecko|Microsoft Edge)\b/
const EDGE_BESIDE_A_NAME =
  /\bEdge\b.*\b(?:Chrome|Chromium|Safari|Firefox|Brave|WebKit|Gecko)\b|\b(?:Chrome|Chromium|Safari|Firefox|Brave|WebKit|Gecko)\b.*\bEdge\b/
const USER_AGENT = /navigator\.userAgent|userAgentData/

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path)
    return /\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** The lines of a file that name a browser or read the user agent. `-webkit-` property names and `webkitGetAsEntry` are not names. */
function offences(path: string): string[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line, i) => {
      const text = line.replace(/-webkit-[a-z-]+/g, '').replace(/webkitGetAsEntry/g, '')
      return NAMES.test(text) || EDGE_BESIDE_A_NAME.test(text) || USER_AGENT.test(text) ? [`${relative(process.cwd(), path)}:${i + 1}: ${line.trim()}`] : []
    })
}

describe('no browser names', () => {
  it('appear in the product source', () => {
    expect(files(ROOT).flatMap(offences)).toEqual([])
  })

  it('appear in the example board that ships with the app', () => {
    expect(offences(resolve(ROOT, 'examples/how-anatomy-works.board.json'))).toEqual([])
  })
})
