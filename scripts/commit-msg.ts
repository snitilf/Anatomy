// The commit-msg hook: the subject is `type(scope): summary`, and the message names no AI tool as an author.
// `scripts/pr-text.ts` checks the title and body of a pull request with the same rules, because main gets the squashed pull request, not these commits.
// Set SKIP_SIMPLE_GIT_HOOKS=1 to skip it for one commit.
import { readFileSync } from 'node:fs'

/** The types of a subject: the ones the history of main uses. */
export const COMMIT_TYPES = ['feat', 'fix', 'test', 'docs', 'refactor', 'chore', 'perf', 'style', 'ci', 'copy', 'build', 'revert'] as const

/** `type(scope): summary`. The scope is optional, as in `ci: ...`, and is lower case words joined by hyphens. */
const CONVENTIONAL = new RegExp(`^(?:${COMMIT_TYPES.join('|')})(?:\\([a-z0-9]+(?:-[a-z0-9]+)*\\))?!?: \\S`)

/** The subject that git and GitHub write for a revert. */
const REVERT = /^Revert "/
/** The subjects that git writes for a local commit only: a merge, and the commits that `git rebase --autosquash` folds away. */
const GIT_WRITTEN = /^(?:Merge (?:branch|branches|remote-tracking branch|pull request|tag|commit) |(?:fixup|squash|amend)! )/

/**
 * A line that says an AI tool generated the work: the verb, then with, by or using, then the name of a tool. A file that a
 * script generated passes. The `_` of italic text is an edge of a word here, which it is not for `\b`.
 */
const GENERATED_LINE =
  /(?<![a-z0-9])generated (?:with|by|using)\b.*(?<![a-z0-9])(?:claude|anthropic|openai|chatgpt|gpt|copilot|codex|gemini|devin|aider|windsurf|codeium|cursor|ai)(?![a-z0-9])/i
/** The robot emoji that tools put in front of their attribution line. */
const ROBOT = '\u{1F916}'
const CO_AUTHOR = /^\s*co-authored-by:\s*(.*)$/i

/** Names of AI tools. A person can be called Claude, so Claude counts only with a product word after it, or alone. */
const AI_NAME =
  /\b(?:anthropic|openai|chatgpt|gpt-?\d|copilot|codex|gemini|devin|aider|windsurf|codeium|cursor ?agent)\b|\bclaude(?: (?:code|opus|sonnet|haiku|fable|ai|\d))|^claude$/i
/** Mail domains of AI tool makers. */
const AI_DOMAIN = /@(?:[\w-]+\.)*(?:anthropic\.com|openai\.com|cursor\.com|cursor\.sh)\b/i
/** The one bot that may be a co-author: dependabot, on the commits it makes on GitHub. */
const ALLOWED_BOT = 'dependabot[bot]'

/** Whether a co-author, `Name <mail>`, is an AI tool and not a person. */
function aiCoAuthor(value: string): boolean {
  const parts = /^([^<]*)<([^>]*)>/.exec(value)
  const name = (parts?.[1] ?? value).trim()
  const mail = parts?.[2] ?? ''
  if (name.endsWith('[bot]') && name !== ALLOWED_BOT) return true
  return AI_NAME.test(name) || AI_DOMAIN.test(mail) || AI_NAME.test(mail.split('@')[0] ?? '')
}

/** What is wrong with a subject or a pull request title, or undefined. `local` also allows the merge and fixup subjects of a local commit. */
export function subjectProblem(subject: string, local: boolean): string | undefined {
  if (CONVENTIONAL.test(subject) || REVERT.test(subject) || (local && GIT_WRITTEN.test(subject))) return undefined
  return `"${subject}" is not type(scope): summary. The types are ${COMMIT_TYPES.join(', ')}, and the scope is lower case, for example fix(workspace): keep the notes`
}

/** Each line of the text that says an AI tool wrote it: an AI co-author, a "Generated with" line, or the robot emoji. */
export function attributionProblems(text: string): string[] {
  const problems: string[] = []
  for (const [index, line] of text.split('\n').entries()) {
    const where = `line ${index + 1}`
    const coAuthor = CO_AUTHOR.exec(line)
    if (coAuthor && aiCoAuthor(coAuthor[1] ?? '')) problems.push(`${where} names an AI tool as a co-author: ${line.trim()}`)
    else if (GENERATED_LINE.test(line) || line.includes(ROBOT)) problems.push(`${where} is an AI attribution line: ${line.trim()}`)
  }
  return problems
}

/** The message as git keeps it: no comment lines, and nothing below the scissors line of `git commit --verbose`. */
function cleaned(message: string): string {
  const lines = message.replace(/\r\n/g, '\n').split('\n')
  const scissors = lines.findIndex((line) => /^# -+ >8 -+$/.test(line))
  return (scissors === -1 ? lines : lines.slice(0, scissors)).filter((line) => !line.startsWith('#')).join('\n')
}

/** What is wrong with a commit message. An empty list means git may record it. */
export function commitMessageProblems(message: string): string[] {
  const text = cleaned(message)
  const subject = text.split('\n').find((line) => line.trim() !== '') ?? ''
  const problems = attributionProblems(text)
  const bad = subjectProblem(subject, true)
  return bad === undefined ? problems : [bad, ...problems]
}

if (import.meta.main) {
  const file = process.argv[2]
  if (file === undefined) {
    console.error('commit-msg: give the path of the message file')
    process.exit(1)
  }
  const problems = commitMessageProblems(readFileSync(file, 'utf8'))
  if (problems.length > 0) {
    for (const problem of problems) console.error(`commit-msg: ${problem}`)
    process.exit(1)
  }
}
