import { afterEach, expect, it, vi } from 'vitest'
import type * as bridgeModule from '../release/bridge.mjs'
import { createBridge } from '../release/bridge.mjs'
import type * as ticketsModule from '../release/tickets.mjs'
import { ticketStore } from '../release/tickets.mjs'
import { anatomyBridge } from './bridge'

vi.mock('../release/tickets.mjs', async (original) => {
  const actual = await original<typeof ticketsModule>()
  return { ...actual, ticketStore: vi.fn(actual.ticketStore) }
})
vi.mock('../release/bridge.mjs', async (original) => {
  const actual = await original<typeof bridgeModule>()
  return { ...actual, createBridge: vi.fn(actual.createBridge) }
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it.each([undefined, ''])('takes no launch ticket and reads no app data folder when ANATOMY_HOME is %j', (home) => {
  vi.stubEnv('ANATOMY_HOME', home)
  anatomyBridge()
  expect(ticketStore).not.toHaveBeenCalled()
  expect(createBridge).toHaveBeenCalledWith({})
})

it('takes the launch tickets of the folder in ANATOMY_HOME', () => {
  vi.stubEnv('ANATOMY_HOME', '/tmp/anatomy-home')
  anatomyBridge()
  expect(ticketStore).toHaveBeenCalledExactlyOnceWith('/tmp/anatomy-home')
  expect(vi.mocked(createBridge).mock.lastCall?.[0]?.tickets).toBeDefined()
})
