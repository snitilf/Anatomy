import type { ItemState } from './state'

// On its own, with nothing but types behind it: the home page reads one color of it, and `state.ts` brings the layer code along.

/**
 * The color of each state, one per state. The plain token is for the glyph and the -text token is for the word.
 * Not sent is still only the user's, so it is blue. Sent, declined and left out wait on nothing, so they are neutral. An answer is
 * what needs the user, so it is amber. Kept and adopted are done, so they are green. A part that may be out of date, or a
 * note that lost its part, needs a check, so they are yellow.
 */
export const STATE_TONE: Record<ItemState, { glyph: string; text: string }> = {
  unsent: { glyph: '--yours', text: '--yours-text' },
  skipped: { glyph: '--fg-3', text: '--fg-3' },
  sent: { glyph: '--fg-3', text: '--fg-3' },
  answered: { glyph: '--attention', text: '--attention-text' },
  kept: { glyph: '--success', text: '--success-text' },
  adopted: { glyph: '--success', text: '--success-text' },
  declined: { glyph: '--fg-3', text: '--fg-3' },
  outdated: { glyph: '--warning', text: '--warning-text' },
  relinking: { glyph: '--warning', text: '--warning-text' },
}
