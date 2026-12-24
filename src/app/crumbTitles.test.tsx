import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CutTip from './CutTip'
import { CrumbButton } from './SelectionTrail'
import { cutLongNames, tipOf } from '../test/cutNames'

const SHORT = 'Backend'
const LONG = 'A very long name for a group that cannot fit on one line of the bar'

cutLongNames()
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const crumb = (label: string) => (
  <>
    <CrumbButton label={label} onClick={() => {}} />
    <CutTip />
  </>
)

describe('a crumb has a tooltip only while its name is cut short (D233)', () => {
  it('a short name has none, a long one has its full text, and the name stays the accessible name', () => {
    render(
      <>
        <CrumbButton label={SHORT} onClick={() => {}} />
        {crumb(LONG)}
      </>,
    )
    expect(tipOf(screen.getByRole('button', { name: SHORT }))).toBeUndefined()
    expect(tipOf(screen.getByRole('button', { name: LONG }))).toBe(LONG)
  })

  it('measures again when a rename changes the text', () => {
    const { rerender } = render(crumb(SHORT))
    expect(tipOf(screen.getByRole('button'))).toBeUndefined()
    rerender(crumb(LONG))
    expect(tipOf(screen.getByRole('button'))).toBe(LONG)
    rerender(crumb(SHORT))
    expect(tipOf(screen.getByRole('button'))).toBeUndefined()
  })

  it('leaves the native tooltip out, which waits longer and looks like no other', () => {
    render(crumb(LONG))
    expect(screen.getByRole('button')).not.toHaveAttribute('title')
  })
})
