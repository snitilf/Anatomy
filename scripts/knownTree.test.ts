import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

/*
 * .github/scripts/known-tree.sh decides whether a push to main may skip the tests, because the same tree already passed.
 * A wrong "green" would let an untested tree onto main, so every case here must leave `green=true` unwritten, except the exact match.
 * The script runs against a fake `gh` that answers from canned JSON, and the real `jq` filters it as `gh --jq` does.
 */
const script = join(process.cwd(), '.github/scripts/known-tree.sh')
const work = mkdtempSync(join(tmpdir(), 'known-tree-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const REPO = 'owner/anatomy'
const REPO_ID = 1000
const FORK_ID = 2000
const MAIN = 'a'.repeat(40)
const TREE = 'b'.repeat(40)
const HEAD = 'c'.repeat(40)
const OTHER_TREE = 'd'.repeat(40)
const RUN = 5551

const FAKE_GH = `#!/bin/bash
dir="$FAKE_GH_DIR"
n=$(( $(cat "$dir/count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$dir/count"
echo "$*" >> "$dir/calls"
if [ "\${FAKE_GH_FAIL:-}" = "$n" ]; then echo "gh: HTTP 500" >&2; exit 1; fi
[ "$1" = api ] || exit 2
shift
endpoint=""
filter=""
while [ $# -gt 0 ]; do
  case "$1" in
    --jq) filter="$2"; shift 2 ;;
    --paginate) shift ;;
    *) endpoint="$1"; shift ;;
  esac
done
path="\${endpoint%%\\?*}"
file="$dir/$(echo "$path" | tr '/' '_').json"
if [ ! -f "$file" ]; then echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi
if [ -n "$filter" ]; then jq -r "$filter" "$file"; else cat "$file"; fi
`

interface Artifact {
  name?: string
  expired?: boolean
  workflow_run: { id: number | string; repository_id: number; head_repository_id: number; head_sha: string }
}
interface Job {
  name: string
  conclusion: string | null
  run_id?: number
  head_sha?: string
}

/** A world in which one run of this repository passed on the head commit `HEAD`, whose tree is the tree of the commit pushed to main. */
function world() {
  const good: Artifact = {
    name: `green-${TREE}`,
    expired: false,
    workflow_run: { id: RUN, repository_id: REPO_ID, head_repository_id: REPO_ID, head_sha: HEAD },
  }
  const jobs = (): Job[] => ['static', 'check', 'e2e', 'performance', 'mark'].map((name) => ({ name, conclusion: 'success', run_id: RUN, head_sha: HEAD }))
  return {
    mainTree: TREE as string,
    headTree: TREE as string,
    artifacts: [good] as Artifact[],
    jobs: jobs(),
    jobsOf: new Map<string, Job[]>(),
    fresh: jobs,
    good,
  }
}
type World = ReturnType<typeof world>

let counter = 0
/** Writes the canned answers, runs the script, and says what it wrote and how often it called `gh`. */
function run(w: World, options: { fail?: number; env?: Record<string, string | undefined> } = {}) {
  const dir = join(work, `case-${counter++}`)
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'gh'), FAKE_GH)
  chmodSync(join(bin, 'gh'), 0o755)
  const answer = (path: string, body: unknown) => writeFileSync(join(dir, `${path.replaceAll('/', '_')}.json`), JSON.stringify(body))
  answer(`repos/${REPO}/git/commits/${MAIN}`, { tree: { sha: w.mainTree } })
  answer(`repos/${REPO}/git/commits/${HEAD}`, { tree: { sha: w.headTree } })
  answer(`repos/${REPO}/actions/artifacts`, { total_count: w.artifacts.length, artifacts: w.artifacts })
  answer(`repos/${REPO}/actions/runs/${RUN}/jobs`, { total_count: w.jobs.length, jobs: w.jobs })
  for (const [id, jobs] of w.jobsOf) answer(`repos/${REPO}/actions/runs/${id}/jobs`, { total_count: jobs.length, jobs })
  const output = join(dir, 'output')
  const summary = join(dir, 'summary')
  writeFileSync(output, '')
  writeFileSync(summary, '')
  const env: Record<string, string | undefined> = {
    PATH: `${bin}:${process.env['PATH'] ?? ''}`,
    HOME: dir,
    FAKE_GH_DIR: dir,
    FAKE_GH_FAIL: options.fail === undefined ? '' : String(options.fail),
    GITHUB_REPOSITORY: REPO,
    GITHUB_SHA: MAIN,
    GITHUB_SERVER_URL: 'https://github.com',
    REPOSITORY_ID: String(REPO_ID),
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    ...options.env,
  }
  const result = spawnSync('bash', [script], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' })
  const calls = existsSync(join(dir, 'count')) ? Number(readFileSync(join(dir, 'count'), 'utf8')) : 0
  return {
    green: /^green=true$/m.test(readFileSync(output, 'utf8')),
    output: readFileSync(output, 'utf8'),
    summary: readFileSync(summary, 'utf8'),
    status: result.status,
    text: result.stdout + result.stderr,
    calls,
    dir,
  }
}

describe('known-tree.sh', () => {
  it('says green for a run of this repository that passed on a commit with the tree of main, and links the run', () => {
    const result = run(world())
    expect(result.green).toBe(true)
    expect(result.status).toBe(0)
    expect(result.summary).toContain(`https://github.com/${REPO}/actions/runs/${RUN}`)
    expect(result.summary).toContain(TREE)
  })

  it('says green for a run of the workflow for main, where the jobs are named after the calling job', () => {
    const w = world()
    w.jobs = w.fresh().map((job) => ({ ...job, name: `ci / ${job.name}` }))
    expect(run(w).green).toBe(true)
  })

  it('says green when forks filled the first page of marks with the same name, because only marks of this repository are looked at', () => {
    const w = world()
    const forged: Artifact = { ...w.good, workflow_run: { ...w.good.workflow_run, id: 9, head_repository_id: FORK_ID } }
    w.artifacts = [...Array.from({ length: 150 }, () => forged), w.good]
    expect(run(w).green).toBe(true)
  })

  it('says green for the second mark when the first one is bad', () => {
    const w = world()
    const badRun = { ...w.good, workflow_run: { ...w.good.workflow_run, id: 777 } }
    w.jobsOf.set(
      '777',
      w.fresh().map((job) => ({ ...job, run_id: 777, conclusion: job.name === 'e2e' ? 'failure' : 'success' })),
    )
    w.artifacts = [badRun, w.good]
    expect(run(w).green).toBe(true)
  })

  describe('is not green', () => {
    it('when no mark exists', () => {
      const w = world()
      w.artifacts = []
      const result = run(w)
      expect(result.green).toBe(false)
      expect(result.status).toBe(0)
      expect(result.text).toContain('No run that counts has tested tree')
    })

    it('when the mark expired', () => {
      const w = world()
      w.artifacts = [{ ...w.good, expired: true }]
      expect(run(w).green).toBe(false)
    })

    it('when the mark says nothing about expiry', () => {
      const w = world()
      const { expired: _expired, ...rest } = w.good
      w.artifacts = [rest]
      expect(run(w).green).toBe(false)
    })

    it('when the run that wrote the mark belongs to another repository id, as the run of a fork does', () => {
      const w = world()
      w.artifacts = [{ ...w.good, workflow_run: { ...w.good.workflow_run, head_repository_id: FORK_ID } }]
      expect(run(w).green).toBe(false)
    })

    it('when the run belongs to a repository other than this one, although its head is here', () => {
      const w = world()
      w.artifacts = [{ ...w.good, workflow_run: { ...w.good.workflow_run, repository_id: FORK_ID } }]
      expect(run(w).green).toBe(false)
    })

    it('when the head commit of the run holds another tree, as a mark with a made-up name does', () => {
      const w = world()
      w.headTree = OTHER_TREE
      const result = run(w)
      expect(result.green).toBe(false)
      expect(result.text).toContain('not')
    })

    it('when a mark carries another name than the tree of main', () => {
      const w = world()
      w.artifacts = [{ ...w.good, name: `green-${OTHER_TREE}` }]
      expect(run(w).green).toBe(false)
    })

    it('when the check job of the run did not pass', () => {
      const w = world()
      w.jobs = w.fresh().map((job) => (job.name === 'check' ? { ...job, conclusion: 'failure' } : job))
      expect(run(w).green).toBe(false)
    })

    it('when the e2e job of the run was skipped or is not finished', () => {
      for (const conclusion of ['skipped', 'cancelled', null]) {
        const w = world()
        w.jobs = w.fresh().map((job) => (job.name === 'e2e' ? { ...job, conclusion } : job))
        expect(run(w).green, String(conclusion)).toBe(false)
      }
    })

    it('when the run has no check job or no e2e job', () => {
      for (const missing of ['check', 'e2e']) {
        const w = world()
        w.jobs = w.fresh().filter((job) => job.name !== missing)
        expect(run(w).green, missing).toBe(false)
      }
    })

    it('when two jobs are named like a required job, so a job of that name cannot stand in for it', () => {
      const w = world()
      w.jobs = [...w.fresh(), { name: 'e2e', conclusion: 'success', run_id: RUN, head_sha: HEAD }]
      expect(run(w).green).toBe(false)
    })

    it('when the jobs belong to another commit than the run says', () => {
      const w = world()
      w.jobs = w.fresh().map((job) => ({ ...job, head_sha: 'e'.repeat(40) }))
      expect(run(w).green).toBe(false)
    })

    it('when the run has no jobs', () => {
      const w = world()
      w.jobs = []
      expect(run(w).green).toBe(false)
    })

    it('when the tree of main is no tree hash', () => {
      const w = world()
      w.mainTree = 'null'
      expect(run(w).green).toBe(false)
    })

    it('when a value from the lookup would be a shell command, which is never run', () => {
      const w = world()
      const evil = '$(touch pwned)'
      w.artifacts = [
        { ...w.good, workflow_run: { ...w.good.workflow_run, head_sha: evil } },
        { ...w.good, workflow_run: { ...w.good.workflow_run, id: '1; touch pwned' } },
      ]
      const result = run(w)
      expect(result.green).toBe(false)
      expect(existsSync(join(result.dir, 'pwned'))).toBe(false)
      expect(existsSync(join(process.cwd(), 'pwned'))).toBe(false)
    })

    it('when the repository id is missing or no number', () => {
      for (const REPOSITORY_ID of [undefined, '', '1000 or true', '1000)']) {
        const result = run(world(), { env: { REPOSITORY_ID } })
        expect(result.green, String(REPOSITORY_ID)).toBe(false)
        expect(result.status).not.toBe(0)
      }
    })

    it('when the commit or the repository is missing', () => {
      for (const name of ['GITHUB_SHA', 'GITHUB_REPOSITORY']) {
        const result = run(world(), { env: { [name]: undefined } })
        expect(result.green, name).toBe(false)
        expect(result.status, name).not.toBe(0)
      }
    })

    it.each([
      [1, 'the tree of the commit on main'],
      [2, 'the list of marks'],
      [3, 'the tree of the head commit of the run'],
      [4, 'the jobs of the run'],
    ])('when gh exits with an error at call %i, which asks for %s', (call) => {
      const healthy = run(world())
      expect(healthy.green).toBe(true)
      expect(healthy.calls).toBe(4)
      const result = run(world(), { fail: call })
      expect(result.green).toBe(false)
      expect(result.status).not.toBe(0)
      expect(result.calls).toBe(call)
    })
  })

  it('is a script that can run on its own, so a workflow step can call it', () => {
    expect(() => execFileSync('bash', ['-n', script])).not.toThrow()
  })
})
