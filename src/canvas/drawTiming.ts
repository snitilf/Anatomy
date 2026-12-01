/**
 * How long a followed line takes to draw, by its length on screen: a short line takes 240 ms and a long one at most 520 ms,
 * so the tip of every line moves at a like speed.
 */
export const drawMs = (screen: number) => Math.round(Math.min(520, Math.max(240, 180 + screen * 0.35)))
