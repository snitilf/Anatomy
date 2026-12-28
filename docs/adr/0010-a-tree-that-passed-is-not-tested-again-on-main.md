# 0010. A tree that passed is not tested again on main

Status: accepted.

## Context

A squash merge puts on main exactly the tree that CI tested, and a push to main used to run every job again on it.

## Decision

A push to main runs `.github/workflows/main.yml`, which runs `ci.yml` only when the tree has no mark.
A mark is an artifact `green-<tree hash>`, which `ci.yml` uploads after `check` and `e2e` passed, for 7 days.
`.github/scripts/known-tree.sh` counts a mark only when its run has its head commit in this repository, that commit holds the same tree, and both jobs passed on it.
A pull request from a fork makes its run in this repository too, but its head is in the fork, so its marks never count, whatever its workflow file says.
Every doubt runs all jobs, also an error of the API, so an outage costs time and never gives a wrong green.
A tag always runs every job.

## Alternatives rejected

- The Actions cache: a cache that a pull request wrote cannot be read from main.
- A commit status that a script posts: anyone with a token could post one.

## Consequences

- A merge of a pull request that was behind main, by squash or by rebase, has no mark that counts and runs every job.
- A flaky test is not run a second time on main, and no performance numbers are recorded for a push with a mark.
- `scripts/knownTree.test.ts` and `scripts/ci.test.ts` pin what makes a mark count.
