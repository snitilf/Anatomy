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

/** A small icon and quiet words for where something comes from. */
export function SourceNote({ kind, className }: { kind: SourceKind; className?: string | undefined }) {
  const Icon = ICON[kind]
  return (
    <span className={className} data-source={kind}>
      <Icon size={16} />
      <Term meaning={SOURCE_MEANING[kind]}>{SOURCE_LABEL[kind]}</Term>
    </span>
  )
}
