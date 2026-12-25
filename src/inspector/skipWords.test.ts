import { expect, it } from 'vitest'
import { SKIP_WORDS } from './skipWords'

it('says what a mark still needs in five words or less', () => {
  for (const words of Object.values(SKIP_WORDS)) expect(words.split(' ').length, words).toBeLessThanOrEqual(5)
})
