import { must } from '../util/must.ts'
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
  const order = [...tags.keys()].sort((a, b) => Number(must(tags[b]).keep) - Number(must(tags[a]).keep) || a - b)
  for (const i of order) {
    const { box, keep } = must(tags[i])
    const inside = box.left >= map.left - 0.5 && box.right <= map.right + 0.5 && box.top >= map.top - 0.5 && box.bottom <= map.bottom + 0.5
    if (keep || (inside && !names.some((n) => hits(box, n)) && !kept.some((k) => hits(box, k)))) kept.push(box)
    else out.add(i)
  }
  return out
}

/**
 * Sets `data-crowded` on the name tags of a map's far view that would cover another tag, a group name, or the map's edge.
 * Only the tags that stay up are measured: those of the selected tile and of the tiles a walkthrough step lights, in board
 * order. The pointer plays no part, so the same camera and the same step give the same tags wherever it rests. A tag
 * under the pointer shows over the rest by CSS alone. The map is the whole box of the flow, so a tag under the walkthrough
 * bar or the phone sheet counts as inside it.
 * The tags are placed by CSS and moved inside the map by `clampTip`, so this runs after they have drawn. `visibility` does
 * not move a box, so each tag is measured first and its attribute changes only where the answer changed.
 */
export function declutterTags(map: HTMLElement) {
  const shown: { el: HTMLElement; selected: boolean }[] = []
  for (const node of map.querySelectorAll<HTMLElement>('.react-flow__node')) {
    const el = node.querySelector<HTMLElement>('[data-name-tag]')
    if (!el) continue
    const selected = node.classList.contains('selected')
    if ((selected || node.querySelector('[data-highlighted]')) && getComputedStyle(el).display !== 'none') shown.push({ el, selected })
    else delete el.dataset.crowded
  }
  const names = [...map.querySelectorAll<HTMLElement>('button[data-far-label]')]
    .filter((el) => getComputedStyle(el).opacity !== '0')
    .map((el) => el.getBoundingClientRect())
  const tags = shown.map(({ el, selected }) => ({ box: el.getBoundingClientRect(), keep: selected }))
  const crowded = crowdedTags(tags, names, map.getBoundingClientRect())
  for (const [i, { el }] of shown.entries()) {
    if (crowded.has(i) === 'crowded' in el.dataset) continue
    if (crowded.has(i)) el.dataset.crowded = ''
    else delete el.dataset.crowded
  }
}
