/**
 * How long a followed line takes to draw, by its length on screen: a short line takes 240 ms and a long one at most 520 ms,
 * so the tip of every line moves at a like speed. A step that shows with no glide, as when the map comes from the Overview, is
 * one short movement: there a long line takes 360 ms.
 */
export const drawMs = (screen: number, glided: boolean) => Math.round(Math.min(glided ? 520 : 360, Math.max(240, 180 + screen * 0.35)))
