import { FileText, Lightbulb, Quotes, Robot } from '../icons/icons'
import type { IconComponent } from '../icons/Icon'
import type { SourceKind } from '../board/schema'
import { Term } from './Term'
import { SOURCE_LABEL, SOURCE_MEANING } from './labels'

const ICON: Record<SourceKind, IconComponent> = {
  'agent-explanation': Robot,
  'agent-proposal': Lightbulb,
  'documented-intent': FileText,
  'user-stated': Quotes,
}

/** A small icon and quiet words for where something comes from. `iconOnly` keeps the words for screen readers. */
export function SourceNote({ kind, className, iconOnly = false }: { kind: SourceKind; className?: string | undefined; iconOnly?: boolean }) {
  const Icon = ICON[kind]
  const meaning = SOURCE_MEANING[kind]
  return (
    <span className={className} data-source={kind}>
      {iconOnly ? (
        <>
          <Term meaning={meaning}>
            <Icon size={14} />
          </Term>
          <span className="sr-only">{SOURCE_LABEL[kind]}</span>
        </>
      ) : (
        <>
          <Icon size={16} />
          <Term meaning={meaning}>{SOURCE_LABEL[kind]}</Term>
        </>
      )}
    </span>
  )
}
