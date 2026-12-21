# 0004. Work is kept in the project folder or in the browser

Status: accepted. Amended by 0008, 0013, and 0016.

## Context

The agent has to reach the board, and the work of the user has to survive a reload.
Only Chrome and Edge can open a folder and write to it.

## Decision

There are two places for work, and no third.
A project folder: Anatomy reads `.anatomy/board.json`, watches it for a new revision, and writes only inside `.anatomy/`.
This browser: the board and its layer go in IndexedDB.
A save never blocks editing, and a failed save keeps the work in memory and offers an export.

## Alternatives

- A local server for every browser: one more process to install and to keep safe.
- Everything in the browser: the agent could not reach the board.

## Consequences

- The layer and feedback are personal and belong in the `.gitignore` of the project.
