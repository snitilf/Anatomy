/** The node of the part under a screen point. Group areas do not count. */
export function partNodeUnder(x: number, y: number): HTMLElement | undefined {
  for (const el of document.elementsFromPoint(x, y)) {
    const node = el.closest<HTMLElement>('.react-flow__node-card')
    if (node) return node
  }
  return undefined
}
