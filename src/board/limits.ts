// No schema library here: the first script reads the ID rule and the limits, and the schemas load later.

export const LIMITS = {
  fileBytes: 1_000_000,
  components: 60,
  relationships: 200,
  groups: 12,
  items: 100,
  responses: 300,
  scenarios: 20,
  steps: 50,
  highlights: 30,
  references: 10,
  listEntries: 20,
  id: 64,
  title: 120,
  label: 60,
  summary: 280,
  shortText: 600,
  markdown: 4000,
  coordinate: 100_000,
} as const

/** An ID: lowercase letters and digits in words joined by single hyphens. */
export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Whether a value is an ID that a board may use: the form above, and at most `LIMITS.id` long. */
export const isBoardId = (value: unknown): boolean => typeof value === 'string' && value.length <= LIMITS.id && ID_PATTERN.test(value)

/** What the app says about a board file over the size limit. Needs only the size, so a caller can say it before reading the file. */
export function boardTooLargeMessage(bytes: number): string {
  return `The file is ${formatBytes(bytes)}. The limit is ${formatBytes(LIMITS.fileBytes)}.`
}

function formatBytes(bytes: number): string {
  return `${bytes.toLocaleString('en-US')} bytes`
}
