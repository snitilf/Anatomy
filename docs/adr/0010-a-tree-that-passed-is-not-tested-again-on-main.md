# 0010. A tree that passed is not tested again on main

Status: accepted.

## Context

A pull request runs every job of CI, and a squash merge of an up-to-date pull request puts exactly the tree that was tested on main.
A push to main used to run every job a second time on that same tree.
That run found nothing that the run of the pull request had not found, and it held the runner slots that the next pull request needed.

A tree is the content of every tracked file at one commit, named by one hash.
The result of CI is a fact about a tree, so it can be looked up by the tree hash.

## Decision

A push to main runs `.github/workflows/main.yml`, and `ci.yml` no longer starts on a push by itself.
The job `known` of `main.yml` asks whether the tree of the pushed commit already passed, and the job `ci` calls `ci.yml` only when the answer is not "yes".

A mark is an artifact named `green-<tree hash>`, with a life of 7 days.
The last job of `ci.yml`, `mark`, uploads it after `check` and `e2e` passed.
It has no condition, so a run in which one of them failed writes none.
The job never fails the run, because a release waits for it: a mark that could not be written costs one more run on main.

`.github/scripts/known-tree.sh` counts a mark only when all of this holds:

- The artifact is not expired, and the run that wrote it belongs to this repository and has its head commit in this repository.
  A pull request from a fork makes its run in this repository too, but its head is in the fork, so its marks never count, whatever its workflow file says.
- The head commit of that run holds the same tree as the commit on main, so a mark with a made-up name counts for nothing.
- The jobs of that run are for that same commit, and exactly one job `check` and one job `e2e` ended with the conclusion success.

Any other outcome, including an error of the API, a value of an unexpected form and a missing variable, runs every job.
The lookup fails into "not known", so an outage of the API costs time and never gives a wrong green.

A tag always runs every job: the release workflow calls `ci.yml` and never looks for a mark.

## Alternatives rejected

- The Actions cache for the mark: a cache that a pull request wrote cannot be read from main.
- A commit status that a script posts: anyone with a token could post one, and it would weaken what "green" means.
- Running every job on every push to main as before: it repeats work whose result is already known.

## Consequences

- A push to main whose tree has a mark ends in seconds, and its summary links to the run that tested the tree.
- A flaky test is not sampled a second time on main, and the frame-time numbers of the `performance` job on main are not recorded for such a push.
- A new runner image or a new browser version is noticed by the next run that tests a tree, and a mark older than 7 days is not used, so an old tree is tested again.
- A push whose tree has no mark, such as a rebase merge that changed the tree or a squash of a pull request that was behind main, runs every job as before.
- `mark` is a job of `ci.yml`, so it is in the job list that `scripts/ci.test.ts` pins, and that file also pins `main.yml`.
- The shape of a mark and what makes it count are pinned by `scripts/knownTree.test.ts`, which runs the script against canned answers of the API.
