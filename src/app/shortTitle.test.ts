import { describe, expect, it } from 'vitest'
import { shortTitle } from './shortTitle'

describe('the title in the bar', () => {
  it.each([
    ['Checkout rewrite', 'Checkout rewrite'],
    // 28 characters are whole, and one more is cut.
    ['How a language model answers', 'How a language model answers'],
    ['How a language model answers.', 'How a language model…'],
    ['How the Claude Code harness works', 'How the Claude Code harness…'],
    ['Support desk: from a customer message to a closed ticket', 'Support desk: from a…'],
    ['URL shortener: create and open a short link', 'URL shortener: create and…'],
    ['Refund approval for orders: paying back', 'Refund approval for orders…'],
    ['Donaudampfschifffahrtsgesellschaft', 'Donaudampfschifffahrtsgesel…'],
    // One picture of several code points counts as one character and is never cut in two.
    ['👩‍👩‍👧‍👦'.repeat(30), `${'👩‍👩‍👧‍👦'.repeat(27)}…`],
  ])('shows %s as %s', (title, shown) => expect(shortTitle(title)).toBe(shown))
})
