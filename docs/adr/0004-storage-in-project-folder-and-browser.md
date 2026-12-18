# 0004. Work is kept in the project folder or in the browser

Status: accepted. Amended by 0008, 0013, and 0016.

## Context

Anatomy has no server and no accounts.
The agent has to reach the board, and the user's work has to survive a reload.
Browsers differ: Chrome and Edge can open a folder and write to it, and others cannot.

## Decision

There are two places for work, and no third.

- Repository folder (Chrome and Edge).
  The user opens the project folder with the File System Access API.
  Anatomy reads `.anatomy/board.json` and writes the layer, the feedback, and the agent files inside `.anatomy/` only.
  `src/workspace/folder.ts` refuses any other path.
  The app looks at `board.json` about every 2 seconds, so a new revision opens on its own.
- This browser (other browsers, examples, single files).
  The board and its layer go in one IndexedDB database named `anatomy`, in the stores `boards`, `layers`, and `meta`.

The folder handle is kept in IndexedDB, and the user is asked again when the browser needs a click.
Saving is queued and never blocks editing.
If a save fails, the work stays in memory and the app offers an export.

## Alternatives

- A local server that reads and writes the folder for every browser.
  It is one more process to install and to keep safe.
- Store everything in the browser.
  The agent could not reach the board or the feedback.

## Consequences

- The board lives next to the code it explains, so it can be committed.
- The layer and feedback are personal and belong in the project's `.gitignore`.
  The app does not edit `.gitignore`: the agent adds them after it tells the user.
- Nothing leaves the machine, and there is no sync between machines.
- Outside Chrome and Edge, an agent cannot write the board for the user, so the user opens a file instead.
- A file that cannot be read is kept as `layer.backup.json` before a new one starts.
