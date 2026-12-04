import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { pullRequestProblems } from './pr-text.ts'

const BODY = '## Summary\n\nThe notes stay.\n\n## Evidence\n\nTests.\n\n## Risk\n\nTwo-way door.\n\nCloses #277\n'

describe('the text of a pull request', () => {
  it('passes a type(scope): summary title and a body that names its issue', () => {
    expect(pullRequestProblems({ title: 'fix(recent-folders): close the small gaps', body: BODY, author: 'snitilf' })).toEqual([])
  })

  it('passes every way the history names an issue, and the body GitHub writes for a revert', () => {
    for (const reference of ['Closes #1', 'closes #1.', 'Fixes #12', 'Resolves #3', 'Refs #246', 'Part of #9', 'Reverts snitilf/anatomy#283'])
      expect(pullRequestProblems({ title: 'fix(map): glide', body: `Text.\n\n${reference}`, author: 'snitilf' }), reference).toEqual([])
    expect(pullRequestProblems({ title: 'Revert "feat(map): glide"', body: 'Reverts snitilf/anatomy#283', author: 'snitilf' })).toEqual([])
  })

  it('fails a title that is not type(scope): summary', () => {
    for (const title of ['Parts table: a stable name column', 'Fix the map', "Merge branch 'main' into fix/notes", 'fixup! fix(map): glide'])
      expect(pullRequestProblems({ title, body: BODY, author: 'snitilf' }), title).toEqual([
        expect.stringMatching(/^The title ".*" is not type\(scope\): summary/),
      ])
  })

  it('fails AI attribution in the title or the body', () => {
    expect(pullRequestProblems({ title: 'fix(map): glide \u{1F916}', body: BODY, author: 'snitilf' })).toEqual([
      expect.stringMatching(/^The title: line 1 is an AI attribution/),
    ])
    expect(
      pullRequestProblems({
        title: 'fix(map): glide',
        body: `${BODY}\n\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)\n`,
        author: 'snitilf',
      }),
    ).toEqual([expect.stringMatching(/^The body: line 15 is an AI attribution/)])
    expect(pullRequestProblems({ title: 'fix(map): glide', body: `${BODY}\nCo-Authored-By: Claude <noreply@anthropic.com>`, author: 'snitilf' })).toEqual([
      expect.stringMatching(/^The body: line 15 names an AI tool as a co-author/),
    ])
  })

  it('fails a body that names no issue, including the template left at Closes #', () => {
    for (const body of ['', 'Closes #', 'See #12', 'Closes 12', 'Closes #12abc'])
      expect(pullRequestProblems({ title: 'fix(map): glide', body, author: 'snitilf' }), body).toEqual([expect.stringMatching(/^The body names no issue/)])
  })

  it('exempts dependabot', () => {
    expect(pullRequestProblems({ title: 'Bump the minor group', body: '', author: 'dependabot[bot]' })).toEqual([])
  })
})

describe('the pull request text script', () => {
  const run = (env: Record<string, string>) => spawnSync('node', ['scripts/pr-text.ts'], { encoding: 'utf8', env: { ...process.env, ...env } })

  it('exits 0 when the text passes', () => {
    const result = run({ PR_TITLE: 'fix(map): glide', PR_BODY: BODY, PR_AUTHOR: 'snitilf' })
    expect(result.status).toBe(0)
  })

  it('exits 1 with one error annotation per problem, and keeps the text of the pull request inside the annotation', () => {
    const result = run({ PR_TITLE: 'Glide', PR_BODY: 'Line one\n\u{1F916} 100%\n::warning::not a command', PR_AUTHOR: 'snitilf' })
    expect(result.status).toBe(1)
    const lines = result.stdout.trim().split('\n')
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(line).toMatch(/^::error::/)
    expect(lines[1]).toContain('100%25')
  })
})
