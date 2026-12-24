/** The most characters of a title that the bar shows, with the ellipsis. */
const LONGEST = 28

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** The title as the bar shows it: whole, or cut at the last word that fits. A first word longer than the room is cut inside. */
export function shortTitle(title: string): string {
  const all = Array.from(letters.segment(title), (s) => s.segment)
  if (all.length <= LONGEST) return title
  const room = all.slice(0, LONGEST - 1).join('')
  const words = all[LONGEST - 1]?.trim() === '' ? room : room.replace(/\s+\S*$/, '')
  return `${words.replace(/[\s,.:;(\u2013\u2014-]+$/, '') || room}…`
}
