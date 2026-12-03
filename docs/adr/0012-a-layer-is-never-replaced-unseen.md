# 0012. A layer is never replaced unseen

Status: accepted. Extends 0004.

## Context

The notes of the user are in one file, `layer.json`.
Version 0.2.0 wrote that file without a look at what was in it.
Three losses were measured:

- The agent writes a board with another ID, and later the first board again.
  The notes of the first board went to `layer.backup.json`, and the second change of the board replaced that file.
- Two windows on one folder save in turn.
  The later save replaced the notes of the other window.
- Two problems in a row, such as two files that could not be read.
  There was one backup file, so it held only the second one.

## Decision

A save never replaces a text that Anatomy did not read, and never drops a note that is not on the disk in another place.

**A version.**
The version of a file is the SHA-256 of its bytes.
Each save of `layer.json` names the version that it replaces, and a folder refuses the write when the file holds another one.
An ordinary save reads nothing.

**A merge.**
When the file holds another version, the page reads it and makes one layer of both, item by item, against the last layer that both shared.
The page shows the merged layer, and the undo steps are made again on top of it.
When both sides changed one item, the words of this page stay, and the other version becomes a kept copy before the write.
A save tries this 3 times, then it fails, and it stays queued.

**A kept copy.**
A text that the next write would drop goes to `kept/copy.<16 hex>.json`, named by its own version.
The same text is kept once, and a copy is never replaced and never removed by Anatomy.
A folder holds at most 200 copies, and a save that needs one more waits and says that it did not save.

**A parked layer.**
The layer of a board that is no longer in the folder goes to `kept/parked.<board ID>.json`.
It returns when a board with that ID returns.
Anatomy removes a parked layer after its notes are in `layer.json`, and it removes no other file.

**A file that cannot be read.**
A file that is too large, that Anatomy may not read, or whose bytes are not text is never replaced.
The board opens without it, and the changes stay on the page.
Each later save looks again, and merges when the file can be read.

**The old backup.**
Anatomy no longer writes `layer.backup.json`.
When it holds the layer of a board that has none, that layer is parked once.
The file itself stays.

## Where this is not exact

A check and the write after it are one step only where the place for the files makes them one.

- The server checks and writes one file in one queue, so it is exact for one server process.
  Two server processes on one folder, such as the `anatomy` command and a development server, have a gap of about a millisecond between the last check and the replace.
- A program outside Anatomy that writes `layer.json` in that gap is not seen either.
- The folder picker of the browser has no atomic replace.
  A lock in the browser keeps the tabs of one browser apart, and three gaps of some milliseconds stay:
  a program outside the lock that writes between the last compare and the close of the file,
  a tab that dies after that close and before it knows,
  and a write between the last check and the removal of a parked layer.

A merge reads an item that is gone from the file as deleted.
A program that puts an older `layer.json` of the same board back under an open page, such as a checkout of a tracked file, deletes the newer notes in this sense.
The same holds for a save that was lost in one of the gaps above.

## Alternatives rejected

- One numbered backup for each save: the folder grows with every save, and nobody can tell which one matters.
- A lock file: a page that dies leaves it behind, and a page that cannot take it cannot save.
- The layer of each board in a file of its own from the start: agents and users know `layer.json`, and an older version of Anatomy would find no notes.
- A question to the user at each conflict: the user did nothing wrong, and a wrong answer loses notes.

## Consequences

- The notes of a board survive any number of board changes, and those of two windows on one folder end in one file.
- A folder can hold kept copies that the user may delete.
  The `kept` folder has a `.gitignore` that ignores everything in it.
- A layer restored from a parked file that is older than the page brings back a note that was deleted, because a loss is worse than a note too many.
- The rules are in `src/workspace/layerFile.ts`, with a test for each one, and the merge is in `src/layer/merge.ts`.
