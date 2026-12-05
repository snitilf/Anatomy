// The check of a pull request's title and body, run by .github/workflows/pr-text.yml.
// Main gets each pull request as one squashed commit whose subject is the title, so the title follows the commit rules of scripts/commit-msg.ts.
// The body names the issue the pull request is for, and neither names an AI tool as an author. Pull requests by dependabot are exempt.
import { attributionProblems, subjectProblem } from './commit-msg.ts'

export interface PullRequest {
  title: string
  body: string
  author: string
}

/** `Closes #12`, `Fixes #12`, `Part of #12`, `Refs #12`, or the `Reverts owner/repo#12` that GitHub writes for a revert. */
const ISSUE_REFERENCE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs|part of|reverts)\s+(?:[\w.-]+\/[\w.-]+)?#\d+\b/i

/** What is wrong with the text of a pull request. An empty list means it passes. */
export function pullRequestProblems({ title, body, author }: PullRequest): string[] {
  if (author === 'dependabot[bot]') return []
  const problems: string[] = []
  const bad = subjectProblem(title, false)
  if (bad !== undefined) problems.push(`The title ${bad}`)
  for (const problem of attributionProblems(title)) problems.push(`The title: ${problem}`)
  for (const problem of attributionProblems(body)) problems.push(`The body: ${problem}`)
  if (!ISSUE_REFERENCE.test(body)) problems.push('The body names no issue. End it with Closes #<number>, or Refs #<number> when the issue stays open.')
  return problems
}

if (import.meta.main) {
  const problems = pullRequestProblems({
    title: process.env['PR_TITLE'] ?? '',
    body: process.env['PR_BODY'] ?? '',
    author: process.env['PR_AUTHOR'] ?? '',
  })
  // A workflow command ends at a line break, so the text of the pull request is escaped to stay inside its message.
  const escaped = (text: string) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  for (const problem of problems) console.log(`::error::${escaped(problem)}`)
  if (problems.length > 0) process.exit(1)
  console.log('The title and the body of the pull request pass.')
}
