/** The shortest draw. With no glide before it, as when the map comes from the Overview, every line takes this, so the step is one short movement. */
const SHORT_MS = 240

/**
 * How long a followed line takes to draw. After a glide it goes by its length on screen: a short line takes 240 ms and a long one
 * at most 520 ms, so the tip of every line moves at a like speed.
 */
export const drawMs = (screen: number, glided: boolean) => (glided ? Math.round(Math.min(520, Math.max(SHORT_MS, 180 + screen * 0.35))) : SHORT_MS)
