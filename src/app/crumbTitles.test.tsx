import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CrumbButton } from './SelectionTrail'
import { cutLongNames } from '../test/cutNames'

const SHORT = 'Backend'
const LONG = 'A very long name for a group that cannot fit on one line of the bar'

cutLongNames()

describe('a crumb has a native title only while its name is cut short (D233)', () => {
  it('a short name has none, a long one has its full text, and the name stays the accessible name', () => {
    render(
      <>
        <CrumbButton label={SHORT} onClick={() => {}} />
        <CrumbButton label={LONG} onClick={() => {}} />
      </>,
    )
    expect(screen.getByRole('button', { name: SHORT })).not.toHaveAttribute('title')
    expect(screen.getByRole('button', { name: LONG })).toHaveAttribute('title', LONG)
  })

  it('measures again when a rename changes the text', () => {
    const { rerender } = render(<CrumbButton label={SHORT} onClick={() => {}} />)
    expect(screen.getByRole('button')).not.toHaveAttribute('title')
    rerender(<CrumbButton label={LONG} onClick={() => {}} />)
    expect(screen.getByRole('button')).toHaveAttribute('title', LONG)
    rerender(<CrumbButton label={SHORT} onClick={() => {}} />)
    expect(screen.getByRole('button')).not.toHaveAttribute('title')
  })

  it('measures a crumb that mounts later, as a fold does', () => {
    const { rerender } = render(<div />)
    rerender(<CrumbButton label={LONG} onClick={() => {}} />)
    expect(screen.getByRole('button')).toHaveAttribute('title', LONG)
  })
})
