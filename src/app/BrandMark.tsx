/** The drawing without its margins. The foot of the picture is the foot of the heavy leg, the lowest point of the mark. */
const INK = { x: 3.5, y: 1.5, width: 17, height: 21 }

/** Its height on the screen, in whole px. It is a little over the capitals of the name beside it. */
const HEIGHT = 12

/**
 * The mark of Anatomy: an A made of two bones, a light one that leans on a heavy one, with a thin gap where they meet.
 * It is one path in the text color, so it follows the theme with the words around it, and it is the same drawing as
 * `public/favicon.svg`, which keeps the margins of the 24 grid. It is a letter in the line of the name: it has no margins here, and
 * what holds it puts its foot on the baseline.
 * It is a picture with no name of its own: what holds it says what it is.
 */
export function BrandMark() {
  return (
    <svg
      data-testid="brand-mark"
      width={(HEIGHT * INK.width) / INK.height}
      height={HEIGHT}
      viewBox={`${INK.x} ${INK.y} ${INK.width} ${INK.height}`}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="var(--fg)"
        d="M16 9.3q1 2.7 1.8 5.1t1.9 4.1.5 2.6-1.2 1-1.2-.3-1.6.3-2.1-.2-.5-2 .2-3.1-1.3-4.5-1.9-4.7-1.3-3 1.4-2 2.8-1 .9 1.2.2 2.4 1.4 4.1zM7.7 9.9q-.6 2.1-1.3 5.1t-1.9 4.2-.8 2 1.4.5 1.4.3 1.1-.1.4-2 .1-3 1.3-4.6.8-3.8-1-2.8-.9.1-.6 4.1z"
      />
    </svg>
  )
}
