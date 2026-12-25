/** The whiteboard tools. Select is the default; every other tool returns to it with Escape or V. */
export type Tool = 'select' | 'hand' | 'pen' | 'arrow'

/**
 * Tools that draw: the map stops panning and dragging under them, and a surface over the map takes the pointer.
 * They stay until Escape or V, so the next line or arrow needs no second press of the tool.
 */
export const isDrawing = (tool: Tool) => tool === 'pen' || tool === 'arrow'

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
