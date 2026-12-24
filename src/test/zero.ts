/** Puts each count of work the app keeps back to zero, before a test counts its own. */
export function zero(counts: Record<string, number>): void {
  for (const key of Object.keys(counts)) counts[key] = 0
}
