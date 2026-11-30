import { describe, expect, it, vi } from 'vitest'
import { writeAgentFiles } from './agentFiles'

describe('writeAgentFiles', () => {
  it('is true when the README, the guide, and the schema are written', async () => {
    await expect(writeAgentFiles(vi.fn().mockResolvedValue(true))).resolves.toBe(true)
  })

  it('is false when a write fails', async () => {
    await expect(writeAgentFiles(vi.fn().mockResolvedValue(false))).resolves.toBe(false)
  })

  it('stays true when only the optional script cannot be written', async () => {
    const write = vi.fn((name: string) => Promise.resolve(name !== 'anatomy.mjs'))
    await expect(writeAgentFiles(write)).resolves.toBe(true)
  })
})
