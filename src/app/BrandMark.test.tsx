import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BrandMark } from './BrandMark'

/** The drawing on the 24 grid. */
const BONES =
  'M16 9.3q1 2.7 1.8 5.1t1.9 4.1.5 2.6-1.2 1-1.2-.3-1.6.3-2.1-.2-.5-2 .2-3.1-1.3-4.5-1.9-4.7-1.3-3 1.4-2 2.8-1 .9 1.2.2 2.4 1.4 4.1zM7.7 9.9q-.6 2.1-1.3 5.1t-1.9 4.2-.8 2 1.4.5 1.4.3 1.1-.1.4-2 .1-3 1.3-4.6.8-3.8-1-2.8-.9.1-.6 4.1z'

const favicon = readFileSync(join(process.cwd(), 'public/favicon.svg'), 'utf8')

describe('BrandMark', () => {
  it('is one path in the text color, with no stroke and no second part', () => {
    render(<BrandMark />)
    const svg = screen.getByTestId('brand-mark')
    const shapes = svg.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon, g, use')
    expect(shapes).toHaveLength(1)
    const path = svg.querySelector('path')!
    expect(path.getAttribute('fill')).toBe('var(--fg)')
    expect(path.getAttribute('d')).toBe(BONES)
    expect(path.hasAttribute('stroke')).toBe(false)
    expect(path.hasAttribute('transform')).toBe(false)
    // One flat ink: never the accent, never amber.
    expect(svg.outerHTML).not.toMatch(/--accent|--user|stroke=/)
  })

  it('is the same drawing as the favicon', () => {
    const d = [...favicon.matchAll(/\sd="([^"]*)"/g)].map((m) => m[1])
    expect(d).toEqual([BONES])
  })

  it('is a picture with no name of its own, so what holds it names it', () => {
    render(<BrandMark />)
    const svg = screen.getByTestId('brand-mark')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('focusable', 'false')
  })

  it('has no margins and is a whole number of px high, so its foot can stand on a line', () => {
    render(<BrandMark />)
    const svg = screen.getByTestId('brand-mark')
    const [x, y, width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number]
    // The ink of the path: from the head of the heavy bone to its foot, and from the side of one foot to the side of the other.
    expect([y, y + height]).toEqual([1.5, 22.5])
    expect([x, x + width]).toEqual([3.5, 20.5])
    expect(Number(svg.getAttribute('height'))).toSatisfy(Number.isInteger)
    expect(Number(svg.getAttribute('width')) / Number(svg.getAttribute('height'))).toBeCloseTo(width / height, 5)
  })
})
