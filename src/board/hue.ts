/** How many hues a group box takes: `--group-line-1` to `--group-line-4` in the tokens. */
export const GROUP_HUES = 4

/**
 * The hue of the group at this place in `board.groups`, 1 to {@link GROUP_HUES}: violet, teal, pink, lime, then the same again.
 * The hue is paint only. It comes from the order of the groups and is never stored in a board file.
 */
export const hueOf = (index: number) => (index % GROUP_HUES) + 1

/** The ink of a lit line that leads to a group of this hue. With no group, the text color. */
export const litInk = (hue: number | undefined) => (hue === undefined ? 'var(--fg)' : `var(--group-line-${hue})`)
