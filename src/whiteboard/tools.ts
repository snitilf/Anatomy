/** The whiteboard tools. Select is the default; every other tool returns to it with Escape or V. */
export type Tool = 'select' | 'hand' | 'pen' | 'circle'

/** Tools that go back to Select after one use. The pen stays until Escape or V. */
export const ONE_USE_TOOLS: ReadonlySet<Tool> = new Set(['circle'])

/** Tools that draw: the map stops panning and dragging under them, and a surface over the map takes the pointer. */
export const isDrawing = (tool: Tool) => tool === 'pen' || tool === 'circle'

/**
 * What the map allows under a tool. Hand pans from anywhere and a click still selects, but nothing can be moved.
 * Drawing tools leave the pointer to the draw surface.
 * `chosen` is the tool under a held Space, whose focus stops stay.
 */
export function mapProps(tool: Tool, chosen: Tool = tool) {
  const select = tool === 'select'
  return {
    nodesDraggable: select,
    elementsSelectable: select || tool === 'hand',
    nodesFocusable: chosen === 'select',
    edgesFocusable: chosen === 'select',
    panOnDrag: tool === 'select' || tool === 'hand',
  }
}
