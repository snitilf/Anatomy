import { memo, type CSSProperties } from 'react'
import { EdgeLabelRenderer, type Node, type NodeProps } from '@xyflow/react'
import type { GroupData } from './buildGraph'
import { NAME_CUT_X, NAME_LEFT, NAME_MIDDLE } from './bands'
import { LabelCutout } from './LabelCutout'
import styles from './GroupNode.module.css'

/**
 * A group area, and its name. The area lies under the lines. The name is drawn in the layer of the line labels, above the
 * lines and under the cards, on the same cutout a line label has, so a line that passes under it breaks there (D240).
 */
export const GroupNode = memo(function GroupNode({ data, positionAbsoluteX, positionAbsoluteY }: NodeProps<Node<GroupData>>) {
  const x = positionAbsoluteX + NAME_LEFT - NAME_CUT_X
  const y = positionAbsoluteY + NAME_MIDDLE
  return (
    <>
      <div className={styles.area} data-hue={data.hue} aria-hidden="true" />
      <EdgeLabelRenderer>
        <div
          className={styles.name}
          data-group-name=""
          style={
            {
              transform: `translate(${x}px, ${y}px) translateY(-50%)`,
              maxWidth: data.nameRoom + NAME_CUT_X * 2,
              '--name-cap': data.nameCap,
            } as CSSProperties
          }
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
