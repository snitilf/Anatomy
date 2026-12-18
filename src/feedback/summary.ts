import type { Feedback, FeedbackItem, SkipReason } from './types'

/** The rows of the send summary, in this order. */
const KINDS: readonly { label: string; types: readonly FeedbackItem['type'][] }[] = [
  { label: 'Notes', types: ['note'] },
  { label: 'Questions', types: ['question'] },
  { label: 'Moved connections', types: ['reconnect'] },
  { label: 'Drawings', types: ['drawing', 'shape'] },
]

/** One row per kind of item the feedback holds, with its count. Kinds with nothing in them are left out. */
export function summarize(feedback: Pick<Feedback, 'items' | 'withdrawn'>): { label: string; count: number }[] {
  const rows = KINDS.map(({ label, types }) => ({ label, count: feedback.items.filter((i) => types.includes(i.type)).length }))
  rows.push({ label: 'Deleted since last send', count: feedback.withdrawn.length })
  return rows.filter((r) => r.count > 0)
}

/** Why a mark is left out, for a tooltip. A moved connection whose connection is gone has no row, so it has no text. */
export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  'touches-nothing': 'It has no note and touches nothing.',
  'connection-gone': '',
}

/** The line of the Send menu about the marks a send leaves out. */
export function leftOutLine(reasons: SkipReason[]): string {
  const [only] = reasons
  if (reasons.length === 1 && only) return `1 item left out. ${SKIP_REASON_TEXT[only]}`
  return `${reasons.length} items left out. They say nothing your agent can use.`
}
