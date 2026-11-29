/** A box on the screen, in pixels. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** A name tag that is up in the far view, with whether it must stay: the tag of the selected or the hovered tile. */
export interface TagBox {
  box: Box
  keep: boolean
}

const hits = (a: Box, b: Box) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5

/**
 * Which tags to leave off the map so that none covers another tag, a group name, or runs past the map's edge.
 * A tag that must stay is never left off, and the ones after it give way to it. The rest are kept in order, and a tag
 * that would cover one already kept is left off. Returns the indexes of the tags to leave off.
 */
export function crowdedTags(tags: readonly TagBox[], names: readonly Box[], map: Box): Set<number> {
  const out = new Set<number>()
  const kept: Box[] = []
  const order = [...tags.keys()].sort((a, b) => Number(tags[b]!.keep) - Number(tags[a]!.keep) || a - b)
  for (const i of order) {
    const { box, keep } = tags[i]!
    const inside = box.left >= map.left - 0.5 && box.right <= map.right + 0.5 && box.top >= map.top - 0.5 && box.bottom <= map.bottom + 0.5
    if (keep || (inside && !names.some((n) => hits(box, n)) && !kept.some((k) => hits(box, k)))) kept.push(box)
    else out.add(i)
  }
  return out
}

/**
 * Sets `data-crowded` on the name tags of a map's far view that would cover another tag, a group name, or the map's edge.
 * The tags are placed by CSS and moved inside the map by `clampTip`, so this runs after they have drawn.
 */
export function declutterTags(map: HTMLElement) {
  const els = [...map.querySelectorAll<HTMLElement>('.react-flow__node [data-name-tag]')]
  for (const el of els) delete el.dataset.crowded
  const shown = els.filter((el) => getComputedStyle(el).display !== 'none')
  const names = [...map.querySelectorAll<HTMLElement>('button[data-far-label]')].filter((el) => getComputedStyle(el).opacity !== '0').map((el) => el.getBoundingClientRect())
  const tags = shown.map((el) => {
    const node = el.closest('.react-flow__node')
    return { box: el.getBoundingClientRect(), keep: node?.classList.contains('selected') === true || node?.matches(':hover') === true }
  })
  for (const i of crowdedTags(tags, names, map.getBoundingClientRect())) shown[i]!.dataset.crowded = ''
}
