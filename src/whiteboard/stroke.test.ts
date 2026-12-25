import { expect, it } from 'vitest'
import { inkScale, PEN_SIZE } from './stroke'

it('draws ink wider only where the map is so far away that a line would be too thin to see', () => {
  expect([2, 1, 0.75].map(inkScale)).toEqual([1, 1, 1])
  for (const zoom of [0.5, 0.35, 0.2, 0.1]) expect(PEN_SIZE * zoom * inkScale(zoom)).toBeGreaterThan(1.4)
})
