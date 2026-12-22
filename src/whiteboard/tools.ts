/** The whiteboard tools. Select is the default; every other tool returns to it with Escape or V. */
export type Tool = 'select' | 'hand' | 'pen' | 'circle'

/** Tools that draw: the map stops panning and dragging under them, and a surface over the map takes the pointer. */
export const DRAWING_TOOLS: ReadonlySet<Tool> = new Set(['pen', 'circle'])

/** Tools that go back to Select after one use. The pen stays until Escape or V. */
export const ONE_USE_TOOLS: ReadonlySet<Tool> = new Set(['circle'])

export const isDrawing = (tool: Tool) => DRAWING_TOOLS.has(tool)

/**
 * What the map allows under a tool. Hand pans from anywhere, drawing tools leave the pointer to the draw surface.
 * `chosen` is the tool under a held Space, whose focus stops stay.
 */
export function mapProps(tool: Tool, chosen: Tool = tool) {
  const select = tool === 'select'
  return {
    nodesDraggable: select,
    elementsSelectable: select,
    nodesFocusable: chosen === 'select',
    edgesFocusable: chosen === 'select',
    panOnDrag: tool === 'select' || tool === 'hand',
  }
}
