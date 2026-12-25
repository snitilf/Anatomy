import { afterEach, describe, expect, it, vi } from 'vitest'

// Every worker opens a browser. A run on a developer's machine opens one at a time, and the hosted runner keeps its own count.
const configs = {
  'playwright.config.ts': () => import('../playwright.config.ts'),
  'playwright.browsers.config.ts': () => import('../playwright.browsers.config.ts'),
}

/** The workers that a config sets with `CI` at this value. Unset means Playwright's default, half of the cores. */
async function workersOf(name: keyof typeof configs, ci: string) {
  vi.resetModules()
  vi.stubEnv('CI', ci)
  return (await configs[name]()).default.workers
}

afterEach(() => vi.unstubAllEnvs())

describe('the workers of the browser tests', () => {
  it('are one in both configs on a developer machine', async () => {
    expect(await workersOf('playwright.config.ts', '')).toBe(1)
    expect(await workersOf('playwright.browsers.config.ts', '')).toBe(1)
  })

  it('are four for Chrome and the default for the other browsers in CI', async () => {
    expect(await workersOf('playwright.config.ts', 'true')).toBe(4)
    expect(await workersOf('playwright.browsers.config.ts', 'true')).toBeUndefined()
  })
})
