import { waitFor } from '@testing-library/react'
import { expect } from 'vitest'

/**
 * Waits until the map has drawn its first card.
 * The map is a lazy chunk, and the first import of it makes the dev server transform its whole tree, which takes
 * seconds on a busy machine and no `waitFor` limit can promise. So the import is awaited first, with only the limit of
 * the test itself, and the short wait that follows covers only the render.
 */
export async function mapLoaded(): Promise<void> {
  await import('../canvas/Canvas')
  await waitFor(() => expect(document.querySelector('.react-flow__node-card')).not.toBeNull())
}
