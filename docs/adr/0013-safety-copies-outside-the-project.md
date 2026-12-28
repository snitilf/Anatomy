# 0013. Safety copies outside the project are copies only

Status: accepted. Amends 0004, 0008 and 0011. Amended by 0016.

## Context

The notes of the user are in `.anatomy/layer.json`, which git ignores (0004).
So `git clean -fdx` deletes them, and a clone or a worktree starts without them.

## Decision

The local server keeps safety copies of the layers it writes, in the app data folder (0011).
They are copies only: the layer in the project stays the one place of the work, and nothing needs a copy to open a board.
A copy comes back only by a merge into the open layer, never by replacing a file.

- After each write of a layer through the bridge, the server writes the same bytes, in plain text, to `copies/<board ID>/`, with a name from the real path of the folder.
  The board ID comes first, because a clone has the same board and another path.
- The last copy is also kept as a dated one when the newest dated copy is old or there is none, when the new layer drops an item that it holds, or when the file in the project is not the one that it replaced (a checkout, a sync service).
  So the words that a rollback replaced stay on disk.
  When there are too many dated copies, the one that loses the least goes first.
  `scripts/release/copies.mjs` and `scripts/copies.test.ts` hold these rules and their numbers.
- The answer to a save goes out before its copy is made, so a failed copy changes no answer and no file of the project.
- Two requests of the bridge, with every check of 0008, list the copies and read one.
  Both serve only the board that `board.json` of an opened folder names, which the page cannot write, and no request lists every board.
  The list shows the paths of other folders that had the board, so the user knows whose notes are offered.
  It also names the hash of the last save of the open folder, so a page can tell a file that Anatomy wrote from one that another program changed.

## How to delete the copies

Stop the server, and delete the `copies` folder in the app data folder, or one folder of a board in it.
The place is in [the command](../command.md#the-app-data-folder).
Nothing in a project is lost, and no setting turns the copies off.

## Alternatives rejected

- A database of all work: a second truth can disagree with the first.
- Copies in the project, in `kept/`: `git clean -fdx` deletes them too.
- Copies keyed by folder only: a worktree would not find the notes of the first checkout.

## Consequences

- The sentence of 0011 that the app data folder holds no work of the user no longer holds.
- Notes of a confidential project are in the app data folder and in a backup of it.
  Deleting the project does not delete them.
- Any program of the same user can change the copies, but it can do the same to the project, so this is not a boundary.
- A clone with the board ID of another project is offered the notes of that one, and nothing is copied until the user says so.
- The development server and the preview server keep no copies.
- A folder that moved, or one that is reached by two real paths, counts as another folder.
- Only item IDs are compared, so of copies with the same items and other words some go by time, and a copy with one lost note can go when 30 others hold more.
- The copies of one board in one folder are bounded, and the number of boards and folders is not.
