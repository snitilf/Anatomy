import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RevisionMark } from './RevisionMark'
import { REVISION_WORDS, type MarkKind } from './revisionWords'

const KINDS: MarkKind[] = ['new', 'changed', 'removed']

describe('RevisionMark', () => {
  it.each(KINDS)('draws %s as a bead with its word in the page, hidden from a screen reader', (kind) => {
    const { container } = render(<RevisionMark kind={kind} />)
    const mark = container.querySelector(`[data-bead="${kind}"]`)!
    expect(mark).toHaveAttribute('aria-hidden', 'true')
    expect(mark.querySelector('svg')).not.toBeNull()
    expect(mark.querySelector('[data-bead-word]')).toHaveTextContent(REVISION_WORDS[kind])
  })

  it('says the three words New, Changed and Removed', () => {
    expect(KINDS.map((kind) => REVISION_WORDS[kind])).toEqual(['New', 'Changed', 'Removed'])
  })

  it('draws a different glyph for each kind: a plus, a dot and a minus', () => {
    const glyph = (kind: MarkKind) => {
      const { container } = render(<RevisionMark kind={kind} />)
      return container.querySelector('svg')!.innerHTML
    }
    const drawn = KINDS.map(glyph)
    expect(new Set(drawn).size).toBe(3)
    expect(drawn[0]).toContain('<path')
    expect(drawn[1]).toContain('<circle')
    expect(drawn[2]).toContain('<path')
  })
})
