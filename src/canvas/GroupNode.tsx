import { memo, type CSSProperties } from 'react'
import { EdgeLabelRenderer, useViewportStore, type Node, type NodeProps } from '@xyflow/react'
import type { GroupData } from './buildGraph'
import { NAME_CUT_X, NAME_LEAST, NAME_LEFT, NAME_MIDDLE } from './bands'
import { labelStep } from './far'
import { LabelCutout } from './LabelCutout'
import styles from './GroupNode.module.css'

/**
 * A group area, and its name. The area lies under the lines. The name is drawn in the layer of the line labels, above the
 * lines and under the cards, on the same cutout a line label has, so a line that passes under it breaks there (D240).
 * The name is the handle that a group is dragged by (`useGroupDrag`), and the block is the handle in the far view. Neither
 * pans the map: `nopan` keeps the map's own drag away from them.
 */
export const GroupNode = memo(function GroupNode({ id, data, positionAbsoluteX, positionAbsoluteY }: NodeProps<Node<GroupData>>) {
  const x = positionAbsoluteX + NAME_LEFT - NAME_CUT_X
  const y = positionAbsoluteY + NAME_MIDDLE
  // A name that is cut can be read whole on hover. This renders again only when that changes.
  const cut = useViewportStore((s) => data.nameCap < (labelStep(s.transform[2]) / 10) * NAME_LEAST)
  return (
    <>
      <div className={`${styles.area} nopan`} data-hue={data.hue} aria-hidden="true" />
      <EdgeLabelRenderer>
        <div
          className={`${styles.name} nopan`}
          data-group-name={id.slice('group:'.length)}
          data-gliding={data.gliding || undefined}
          style={
            {
              transform: `translate(${x}px, ${y}px) translateY(-50%)`,
              maxWidth: data.nameRoom + NAME_CUT_X * 2,
              '--name-cap': data.nameCap,
            } as CSSProperties
          }
          title={cut ? data.label : undefined}
          aria-hidden="true"
        >
          <LabelCutout tint={data.nameTint} from="start">
            {data.label}
          </LabelCutout>
        </div>
      </EdgeLabelRenderer>
    </>
  )
})
