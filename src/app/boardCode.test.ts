import { afterEach, describe, expect, it, vi } from 'vitest'

// The code that needs an open board loads on demand. Each test takes a fresh copy of the module, so nothing has loaded yet.

afterEach(() => {
  vi.doUnmock('./boardScript')
  vi.resetModules()
})

describe('the board code', () => {
  it('says so when it is used before it has loaded', async () => {
    vi.resetModules()
    const { boardCode, loadedBoardCode } = await import('./boardCode')
    expect(loadedBoardCode()).toBeUndefined()
    expect(() => boardCode()).toThrow('The board code has not loaded')
  })

  it('loads once, and every caller gets the same code', async () => {
    vi.resetModules()
    const { boardCode, loadBoardCode, loadedBoardCode } = await import('./boardCode')
    const [a, b] = await Promise.all([loadBoardCode(), loadBoardCode()])
    expect(a).toBe(b)
    expect(boardCode()).toBe(a)
    expect(loadedBoardCode()).toBe(a)
  })

  it('tries again after a failed load', async () => {
    vi.resetModules()
    let attempts = 0
    vi.doMock('./boardScript', () => {
      attempts += 1
      if (attempts === 1) throw new Error('the script could not be fetched')
      return { marker: 'loaded' }
    })
    const { loadBoardCode, loadedBoardCode } = await import('./boardCode')
    await expect(loadBoardCode()).rejects.toThrow()
    expect(loadedBoardCode()).toBeUndefined()
    await expect(loadBoardCode()).resolves.toMatchObject({ marker: 'loaded' })
    expect(attempts).toBe(2)
  })
})
