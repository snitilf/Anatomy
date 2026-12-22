/**
 * The times and curves of the motion that JavaScript drives. They are the ones of tokens.css, and motion.test.ts holds
 * them equal.
 */
export const DUR = { press: 80, quick: 120, base: 160, long: 220 } as const
export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
export const EASE_IN_OUT = 'cubic-bezier(0.4, 0, 0.2, 1)'
