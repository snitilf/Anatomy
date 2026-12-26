/**
 * The box that holds a point of the window: the smallest one, so a box inside another wins. A box's ground takes no pointer,
 * so the place of a click says which box it was on, and not what the click landed on.
 */
export function groupAt(map: Element, x: number, y: number): string | undefined {
  let found: { id: string; size: number } | undefined
  for (const node of map.querySelectorAll<HTMLElement>('.react-flow__node-group-area')) {
    const { left, top, right, bottom, width, height } = node.getBoundingClientRect()
    const size = width * height
    const id = node.dataset.id?.slice('group:'.length)
    if (id !== undefined && x >= left && x <= right && y >= top && y <= bottom && (!found || size < found.size)) found = { id, size }
  }
  return found?.id
}
