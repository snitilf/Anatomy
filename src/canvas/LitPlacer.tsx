import { useViewportStore, type Edge } from '@xyflow/react'
import { useLayoutEffect, useMemo } from 'react'
import type { Rect } from '../layout/geometry'
import { groupNameRect } from './bands'
import type { EdgeData } from './buildGraph'
import { labelScale } from './far'
import { RunIndex } from './labelPlacement'
import type { LitLine, LitStore } from './litLabels'
import type { Geometry } from './mapGeometry'

/** Tells the lit labels what is on the map, and at which scale they are drawn. */
export function LitPlacer({
  store,
  edges,
  geometry,
  rects,
  far,
}: {
  store: LitStore
  edges: readonly Edge[]
  geometry: Geometry
  rects: Readonly<Record<string, Rect>>
  far: boolean
}) {
  const scale = useViewportStore((s) => labelScale(s.transform[2], far))
  const around = useMemo(() => {
    const index = new RunIndex()
    const numbers = new Map<string, number>()
    for (const [id, shape] of geometry.edges) {
      index.add(numbers.size, shape.runs ?? [])
      numbers.set(id, numbers.size)
    }
    return { drawn: { index, owner: (id: string) => numbers.get(id) ?? -1 }, cards: Object.values(rects), areas: geometry.groups }
  }, [geometry, rects])
  const lines = useMemo(
    () =>
      edges.flatMap((edge): LitLine[] => {
        const data = edge.data as EdgeData | undefined
        // The lines of a card in hand have no place for a label until the drop.
        if (!data || data.moving) return []
        return [
          {
            id: edge.id,
            from: edge.source,
            to: edge.target,
            selected: edge.selected === true,
            highlighted: data.highlighted,
            active: data.active,
            text: data.shown || data.label,
            mark: data.kind === 'unknown',
            home: { x: data.labelX, y: data.labelY, width: data.labelHidden ? 0 : data.labelWidth, lines: data.labelLines },
            runs: geometry.edges.get(edge.id)?.runs ?? NO_RUNS,
          },
        ]
      }),
    [edges, geometry],
  )
  // The far view draws the names of groups on its own layer, out of the way of the one label it shows.
  const names = useMemo(() => (far ? [] : geometry.groups.map((area) => groupNameRect(area, scale))), [geometry, scale, far])
  useLayoutEffect(() => {
    store.see({ ...around, lines, names, scale, far })
  }, [store, around, lines, names, scale, far])
  return null
}

const NO_RUNS: LitLine['runs'] = []
