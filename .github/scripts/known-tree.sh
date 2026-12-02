#!/usr/bin/env bash
# Says whether the tree of the commit that was just pushed to main already passed CI, so that the push does not test it again.
# The workflow for main runs this script. It reads GITHUB_REPOSITORY, GITHUB_SHA, REPOSITORY_ID and GITHUB_OUTPUT, and calls `gh api` four times.
#
# It writes `green=true` to GITHUB_OUTPUT only at the very end, when every check below held. In every other case it writes nothing,
# and the workflow then runs every job of CI. An error of `gh`, a value that is not what it should be, and a missing variable all end
# the script before that line, so a lookup that fails can cost time and can never give a wrong green.
#
# A mark is an artifact named `green-<tree hash>` that the last job of CI uploads after its required jobs passed. It counts only when:
#   1. the artifact is not expired, and its run belongs to this repository and has its head commit here: a pull request from a fork
#      makes its run in this repository too, with the head in the fork, so it is never counted, whatever its workflow file says;
#   2. the head commit of that run holds the same tree as the commit on main, so a mark with a made-up name counts for nothing;
#   3. the jobs of that run are for that same commit, and exactly one job `check` and one job `e2e` ended with the conclusion success.
set -euo pipefail

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
: "${GITHUB_SHA:?GITHUB_SHA is not set}"
: "${REPOSITORY_ID:?REPOSITORY_ID is not set}"
: "${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}"

hash='^[0-9a-f]{40}$'
number='^[0-9]+$'
if ! [[ "$REPOSITORY_ID" =~ $number ]]; then echo "The repository id is not a number: $REPOSITORY_ID"; exit 1; fi
if ! [[ "$GITHUB_SHA" =~ $hash ]]; then echo "The commit is not a commit hash: $GITHUB_SHA"; exit 1; fi

tree=$(gh api "repos/$GITHUB_REPOSITORY/git/commits/$GITHUB_SHA" --jq .tree.sha)
if ! [[ "$tree" =~ $hash ]]; then echo "The tree of $GITHUB_SHA is not a tree hash: $tree"; exit 1; fi

# Marks of this repository only, newest first. Marks of other repository ids are dropped before the list is cut, so a fork that uploads
# many artifacts with this name cannot push the real mark out of the first ones.
candidates=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/artifacts?name=green-$tree&per_page=100" --jq "
  .artifacts[]
  | select(.name == \"green-$tree\")
  | select(.expired == false)
  | select(.workflow_run.repository_id == $REPOSITORY_ID and .workflow_run.head_repository_id == $REPOSITORY_ID)
  | \"\(.workflow_run.id) \(.workflow_run.head_sha)\"" | awk 'NR <= 20')

while read -r run head extra; do
  [ -n "${run:-}" ] || continue
  if ! [[ "$run" =~ $number && "${head:-}" =~ $hash && -z "${extra:-}" ]]; then echo "Skipped a mark with an unexpected run or commit: $run $head"; continue; fi

  tested=$(gh api "repos/$GITHUB_REPOSITORY/git/commits/$head" --jq .tree.sha)
  if [ "$tested" != "$tree" ]; then echo "Run $run tested tree $tested, not $tree."; continue; fi

  passed=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/jobs?per_page=100&filter=latest" --jq "
    def passed(\$name): [.jobs[] | select(.name | test(\"^(.* / )?\" + \$name + \"\$\"))] | length == 1 and .[0].conclusion == \"success\";
    (.jobs | length) > 0
    and all(.jobs[]; .head_sha == \"$head\" and .run_id == $run)
    and passed(\"check\")
    and passed(\"e2e\")")
  if [ "$passed" != "true" ]; then echo "Run $run did not pass its check and e2e jobs on $head."; continue; fi

  echo "green=true" >> "$GITHUB_OUTPUT"
  echo "Tree $tree passed in run $run: ${GITHUB_SERVER_URL:-https://github.com}/$GITHUB_REPOSITORY/actions/runs/$run" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  echo "Tree $tree passed in run $run."
  exit 0
done <<< "$candidates"

echo "No run that counts has tested tree $tree."
