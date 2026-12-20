import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./Tip.module.css', import.meta.url), 'utf8')
const source = readFileSync(new URL('./Tip.tsx', import.meta.url), 'utf8')

describe('tooltip timing', () => {
  it('opens and closes in one frame, with no transition or animation', () => {
    expect(css).not.toMatch(/transition|animation|data-starting-style|data-ending-style/)
  })

  it('waits 450 ms on the provider and sits 8px from its control', () => {
    expect(source).toContain('<Tooltip.Provider delay={450}>')
    expect(source).toContain('sideOffset={8}')
  })

  it('pads the popup 4px 8px with an 8px gap before the caps', () => {
    expect(css).toMatch(/padding:\s*var\(--space-1\) var\(--space-2\);/)
    expect(css).toMatch(/gap:\s*var\(--space-2\);/)
  })
})
