import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Every source file under src, as a path from the repository root, test files aside. */
function sourceFiles(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

describe('key caps', () => {
  it('are drawn by Kbd alone, so no other file writes a kbd element', () => {
    const offenders = sourceFiles('src')
      .filter((path) => path !== join('src', 'app', 'Kbd.tsx'))
      .filter((path) => readFileSync(path, 'utf8').includes('<kbd'))
    expect(offenders).toEqual([])
  })
})
