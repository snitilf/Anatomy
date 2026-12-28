# 0012. A layer is never replaced unseen

Status: accepted. Extends 0004. Amended by 0016.

## Context

The notes of the user are in one file, `layer.json`, and version 0.2.0 wrote it without a look at what was in it.
Measured losses: a board that changed its ID and came back replaced the first backup, two windows on one folder replaced each other's notes, and two problems in a row left one backup.

## Decision

A save never replaces a text that Anatomy did not read, and never drops a note that is not on the disk in another place.

- Each save names the version of the file that it replaces (the SHA-256 of its bytes), and the folder refuses the write when the file holds another one.
- The page then merges both versions item by item against the last layer that both shared.
  When both changed one item, the words of this page stay, and the other version is kept as a copy first.
- A text that a write would drop goes to `kept/`, and Anatomy never replaces a copy.
  A full folder removes a copy only when newer copies of the same board hold every value in it, and otherwise the save waits and says so.
- When another board takes the place of a board in the folder, the layer of the earlier one is parked in `kept/` and returns with its board.
- A file that cannot be read is never replaced, and the changes stay on the page.
- A board leaves the page only when its layer is saved, or the user agrees.
  A board that the agent writes does not ask, and waits.
- A version that no window of the user wrote, such as a checkout of git, may undo work, so the page keeps its own layer as a copy before it takes that version in.
  A doubt costs one copy and never a note.

The rules are in `src/workspace/layerFile.ts`, `src/workspace/saveLog.ts`, and `src/layer/merge.ts`, and each has a test.

## Where this is not exact

A check and the write after it are one step only where the place makes them one.
Two server processes on one folder, such as the command and the development server, have a gap of about a millisecond.
A program that writes `layer.json` in such a gap is not seen either.

## Alternatives rejected

- One numbered backup for each save: the folder grows, and nobody can tell which one matters.
- A lock file: a page that dies leaves it behind.
- A question at each conflict: the user did nothing wrong, and a wrong answer loses notes.
- A file for the layer of each board: agents and users know `layer.json`, and an older version would find no notes.

## Consequences

- The `kept` folder can hold copies that the user may delete.
- A layer restored from an old parked file can bring back a deleted note, because a loss is worse than a note too many.
