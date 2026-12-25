import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'
import browsers from '../../playwright.browsers.config.ts'
import chrome from '../../playwright.config.ts'

const root = join(import.meta.dirname, '../..')
/** The path as the configs write it, from the root of the repository. */
const PRELOAD = './scripts/test/exitWithParent.ts'
// The timer of each script also ends it after two minutes, so that no process outlives a run that could not stop it.
/** A server that is up: the timer stands in for its open port. */
const UP = "setTimeout(() => process.exit(2), 120_000); console.log('up')"
/** A server that failed to start: nothing of its own keeps it alive. */
const FAILED = 'setTimeout(() => process.exit(2), 120_000).unref()'

const started: ChildProcess[] = []

function preloaded(script: string) {
  const child = spawn(process.execPath, ['--import', PRELOAD, '-e', script], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] })
  started.push(child)
  return { child, ended: once(child, 'exit') }
}

afterEach(async () => {
  for (const child of started.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue
    const gone = once(child, 'exit')
    child.kill('SIGKILL')
    await gone
  }
})

describe('the preload that ends a server with its test run', () => {
  it('keeps the server up while the run holds its stdin, and ends it when that closes', async () => {
    const { child, ended } = preloaded(UP)
    await Promise.race([once(child.stdout, 'data'), ended])
    // Nothing can end it while stdin is open, so a slow machine does not fail this wait.
    await delay(200)
    expect(child.exitCode).toBeNull()
    child.stdin.end()
    expect(await ended).toEqual([0, null])
  })

  it('does not keep alive a server that failed to start', async () => {
    expect(await preloaded(FAILED).ended).toEqual([0, null])
  })

  it.each([
    ['playwright.config.ts', chrome],
    ['playwright.browsers.config.ts', browsers],
  ])('runs the preview server of %s', (_, config) => {
    expect(config.webServer).toMatchObject({
      command: expect.stringContaining(`node --import ${PRELOAD} node_modules/vite/bin/vite.js preview `),
    })
  })
})
