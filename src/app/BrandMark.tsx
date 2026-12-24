/** The drawing without its margins. Its foot is flat, so the foot of the picture is the foot of the mark. */
const INK = { x: 3.36, y: 1.5, width: 17.28, height: 21 }

/** Its height on the screen, in whole px, so its flat top and its foot are sharp. It is a little over the capitals of the name beside it. */
const HEIGHT = 12

/**
 * The mark of Anatomy, Blade: an A cut from one solid form, a light leg and a heavy stem under a flat top, open below the middle.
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
        d="M10.26 2.16A1 1 0 0 1 11.21 1.5L12.8 1.5A1 1 0 0 1 13.74 2.16L20.64 21.5A0.75 0.75 0 0 1 19.94 22.5L14.03 22.5A0.75 0.75 0 0 1 13.32 22L9.75 12L6.18 22A0.75 0.75 0 0 1 5.47 22.5L4.06 22.5A0.75 0.75 0 0 1 3.36 21.5Z"
      />
    </svg>
  )
}
