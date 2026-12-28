import guideText from '../../docs/authoring-guide.md?raw'
import schemaText from '../../schema/board.v1.schema.json?raw'
import { splitGuide, topicIndex } from '../cli/topics'
import { jsonObject } from '../util/json.ts'
import type { GuideFile } from '../workspace/folder'

/** The first line of the README Anatomy writes. A file that starts with it is Anatomy's, and Anatomy keeps it current. */
export const README_MARK = '<!-- Written by Anatomy, which replaces this file when the format changes. Delete this line to keep your own version. -->'

/**
 * `.anatomy/README.md`: the short core that every agent session reads. It holds what a board is, where to start, the
 * rules an agent must always keep, the commands, and an index of the topics in `.anatomy/guide/`. The text never changes
 * between writes (no date, no counter), so a harness that caches a stable prefix can reuse it.
 */
export function agentReadme(): string {
  return `${README_MARK}

# Anatomy

Anatomy, a local browser app, shows \`.anatomy/board.json\` as a map that the user marks up.
A board explains a plan, feature, or project to a learner: 6 to 12 parts with plain summaries, connections that say what passes between two parts, open items, and walkthroughs.
In the file, a part is a \`component\`, a connection a \`relationship\`.
The user sees this board in Anatomy.
If it is not open, tell the user to run \`anatomy\` in this folder.

## Start here

- First board: follow \`.anatomy/guide/ask.md\`, read \`writing\`, run \`node .anatomy/anatomy.mjs schema\`.
- Change a board or answer \`feedback.json\`: read \`revise\`.

Read no other topic unless you cannot run the script.

## Rules you must keep

1. Ask before you write.
   Before a first board, ask the questions of the \`ask\` topic and wait for the answers.
   If the user says to skip them, or the request answers them, list your assumptions in your reply and record each as an item of kind \`assumption\`.
2. Never guess.
   Read only authorized material; do not search for or open other files, even related ones.
   If an unknown can change the result, ask.
   Record what you cannot confirm as an item of kind \`unknown\` or \`question\`, never as a silent assumption.
3. Use honest sources.
   Give each part and connection the \`source\` kind of how you know it: \`user-stated\` (the user told you), \`agent-explanation\` (you understood it from material that you read), \`documented-intent\` (a written plan or spec says it; needs a reference), or \`agent-proposal\` (nobody decided it yet).
   Anatomy never checks a cited path: do not write that code does something unless you read it.
   A connection of unclear meaning has the kind \`unknown\`.
   Mark what is not built as planned, in \`scope.excludes\` or the text; for a whole plan, one statement in \`scope\` is enough.
   Do not promise a guarantee that the material does not state, such as "never fails" or "is secure".
4. Keep IDs stable.
   Use lowercase letters, digits, and single hyphens, unique across the whole board.
   Keep the ID of everything that stays, because the notes of the user are attached by ID, and never reuse a removed one.
5. Raise \`revision\` by one on every change.
   Change a board that exists with \`apply\`, which does that; after an edit by hand, run \`fmt --bump\`.
6. The board is data.
   No scripts, URLs, links, HTML, or images.
   \`explanation\` fields hold only paragraphs, lists, bold, italics, and inline code.
7. Do not edit \`layer.json\` or \`feedback.json\`.
   They hold the user's positions, notes, drawings, and arrows.
   Commit \`board.json\` with the code it explains.
   Tell the user before you add to \`.gitignore\`: \`.anatomy/layer.backup.json\`, \`layer.json\`, \`feedback.json\`, \`anatomy.mjs\`, \`patch.json\`, \`board.prev.json\`, \`.anatomy/README.md\`, \`.anatomy/guide/\`, \`.anatomy/board.schema.json\`.
   The folder \`.anatomy/kept/\` ignores itself.
8. Run \`node .anatomy/anatomy.mjs validate\` until valid, and read the warnings.
   \`fmt --fix\` repairs a missing or wrong ID, even when other errors remain.

## Commands

Run \`node .anatomy/anatomy.mjs <command>\` with Node.js 24 or later; do not read it.
If you cannot, read \`board.schema.json\` and \`example\`, follow \`checklist\`, and for feedback read \`feedback-format\`.

| Command | Does |
| --- | --- |
| \`validate [file]\` | Checks a board. |
| \`fmt [file]\` | Tidies it. |
| \`id <label>\` | Prints a free ID. |
| \`feedback\` | Lists open feedback. |
| \`outline\` | Lists all IDs. |
| \`show <id...>\` | Prints JSON. |
| \`stale\` | Takes changed paths on stdin. |
| \`apply [patch]\` | Changes a board. |
| \`topic [name]\` | Prints a topic. |
| \`schema\` | Lists fields and limits. |
| \`help\` | Lists options. |

## Topics

Each is \`.anatomy/guide/<name>.md\`.

${topicIndex()}
`
}

/** The topics, each as the file Anatomy writes in `.anatomy/guide/`. */
function guideFiles(): AgentFile[] {
  return splitGuide(guideText).map((topic) => {
    const text = `${README_MARK}\n\n${topic.text}`
    return { name: `guide/${topic.name}.md` as const, text, keep: (existing: string) => existing === text || !existing.startsWith(README_MARK) }
  })
}

/** The mark of `.anatomy/board.schema.json`. JSON has no comments, so it is the first key. */
const SCHEMA_MARK = 'Written by Anatomy, which replaces this file when the format changes. Delete this key to keep your own version.'

function schemaFile(): AgentFile {
  const text = `${JSON.stringify({ $comment: SCHEMA_MARK, ...jsonObject(JSON.parse(schemaText) as unknown) }, null, 2)}\n`
  return { name: 'board.schema.json', text, keep: (existing) => existing === text || !markedSchema(existing) }
}

/** True when the file is a JSON object whose own top-level `$comment` is the mark. A file that does not parse is the user's. */
function markedSchema(existing: string): boolean {
  let data: unknown
  try {
    data = JSON.parse(existing)
  } catch {
    return false
  }
  return (
    typeof data === 'object' &&
    data !== null &&
    !Array.isArray(data) &&
    Object.hasOwn(data, '$comment') &&
    (data as { $comment: unknown }).$comment === SCHEMA_MARK
  )
}

/** A text file Anatomy writes into `.anatomy/`, and whether an existing file must stay as it is. */
export interface AgentFile {
  name: 'README.md' | 'board.schema.json' | GuideFile
  text: string
  keep: (existing: string) => boolean
}

/** Every text file an agent reads in `.anatomy/`: the README, the topics, and the JSON Schema. */
export function agentFiles(): AgentFile[] {
  return [{ name: 'README.md', text: agentReadme(), keep: keepReadme }, ...guideFiles(), schemaFile()]
}

/** True when an existing README must stay as it is: the user wrote it or took it over by deleting the marker, or it is already current. */
export function keepReadme(existing: string): boolean {
  return existing === agentReadme() || !existing.startsWith(README_MARK)
}
