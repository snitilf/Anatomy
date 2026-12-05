import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>

/** The fields of package.json that hold dependencies with versions. A new field of this kind needs exact versions too. */
const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides'] as const
/** An exact version: major.minor.patch, with an optional pre-release. No range, no tag, no URL. */
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

describe('the dependencies', () => {
  it('pin every package at an exact version', () => {
    const loose: string[] = []
    for (const field of FIELDS) {
      const entries = (pkg[field] ?? {}) as Record<string, unknown>
      for (const [name, version] of Object.entries(entries))
        if (typeof version !== 'string' || !EXACT.test(version)) loose.push(`${field}.${name}: ${String(version)}`)
    }
    expect(Object.keys((pkg['dependencies'] ?? {}) as object).length).toBeGreaterThan(5)
    expect(loose, 'write the exact version, for example 1.2.3, not ^1.2.3').toEqual([])
  })

  it('has no peer dependencies, whose ranges a private app does not need', () => {
    expect(pkg['peerDependencies']).toBeUndefined()
  })

  it('keeps save-exact in .npmrc, so npm install writes an exact version', () => {
    expect(readFileSync(join(root, '.npmrc'), 'utf8')).toMatch(/^save-exact=true$/m)
  })
})
