import { describe, expect, it } from 'vitest'
import { SOURCE_KINDS } from './schema'
import { isPlanned } from './planned'

describe('isPlanned', () => {
  it('holds for a proposal and for no other source', () => {
    for (const kind of SOURCE_KINDS) expect(isPlanned(kind)).toBe(kind === 'agent-proposal')
  })
})
