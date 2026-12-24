import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BrandMark } from './BrandMark'

/** The drawing on the 24 grid. */
const BLADE =
  'M10.26 2.16A1 1 0 0 1 11.21 1.5L12.8 1.5A1 1 0 0 1 13.74 2.16L20.64 21.5A0.75 0.75 0 0 1 19.94 22.5L14.03 22.5A0.75 0.75 0 0 1 13.32 22L9.75 12L6.18 22A0.75 0.75 0 0 1 5.47 22.5L4.06 22.5A0.75 0.75 0 0 1 3.36 21.5Z'

const favicon = readFileSync(join(process.cwd(), 'public/favicon.svg'), 'utf8')

describe('BrandMark', () => {
  it('is one path in the text color, with no stroke and no second part', () => {
    render(<BrandMark />)
    const svg = screen.getByTestId('brand-mark')
    const shapes = svg.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon, g, use')
    expect(shapes).toHaveLength(1)
    const path = svg.querySelector('path')!
    expect(path.getAttribute('fill')).toBe('var(--fg)')
    expect(path.getAttribute('d')).toBe(BLADE)
    expect(path.hasAttribute('stroke')).toBe(false)
    expect(path.hasAttribute('transform')).toBe(false)
    // One flat ink: never the accent, never amber.
    expect(svg.outerHTML).not.toMatch(/--accent|--user|stroke=/)
  })

  it('is the same drawing as the favicon', () => {
    const d = [...favicon.matchAll(/\sd="([^"]*)"/g)].map((m) => m[1])
    expect(d).toEqual([BLADE])
  })

  it('is a picture with no name of its own, so what holds it names it', () => {
    render(<BrandMark />)
    const svg = screen.getByTestId('brand-mark')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('focusable', 'false')
  })

  it('has no margins and is a whole number of px high, so its top and its foot are sharp and its foot can stand on a line', () => {
    render(<BrandMark />)
    const svg = screen.getByTestId('brand-mark')
    const [x, y, width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number]
    // The ink of the path: from its flat top to its flat foot, and from the tip of one leg to the tip of the other.
    expect([y, y + height]).toEqual([1.5, 22.5])
    expect([x, x + width]).toEqual([3.36, 20.64])
    expect(Number(svg.getAttribute('height'))).toSatisfy(Number.isInteger)
    expect(Number(svg.getAttribute('width')) / Number(svg.getAttribute('height'))).toBeCloseTo(width / height, 5)
  })
})
