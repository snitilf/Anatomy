# 0012. A layer is never replaced unseen

Status: accepted. Extends 0004. Amended by 0016.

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
A write without an answer can be in the file all the same, and another window can write on top of it.
So what the page changed in such a write and then changed back is not read as a change of that window.

**A kept copy.**
A text that the next write would drop goes to `kept/copy.<16 hex>.json`, named by its own version.
The same text is kept once, and a copy is never replaced by Anatomy.
A folder holds at most 200 copies.
A full folder makes room for one more: the oldest copies go first.
A copy goes only when newer copies of the same board hold the same value of everything it holds.
Each entry of a list, each card of a field of cards, and each field of one value, such as the reviewed state, is one value.
The order of the keys and the spacing do not count.
A copy stays when it is the newest copy, when it cannot be read, or when it is not a layer of this format with only the fields that this version knows.
Such a copy may hold anything: a damaged file, a layer of a newer Anatomy, or an overlay of the first format.
The bridge and the browser read the time of a copy to the whole millisecond, and order two copies of one millisecond by name, so both remove the same copies.
When too few copies can go, none goes, and the save that needs one more waits and says that it did not save.

**A parked layer.**
The layer of a board that is no longer in the folder goes to `kept/parked.<board ID>.json`.
It returns when a board with that ID returns.
What the page parked is the layer that it shared last, so the layer that returns is measured from it.
While a parked layer of the board is still there, the layer in `layer.json` was not made from it, and then nothing that is missing there is read as deleted.
An open only looks: the layer of the other board is parked, and it is parked again right before and right after the save that replaces it, because a window on that board can take it back and go in between.
When somebody else replaced it, that window saw it, and nothing is parked again.
The version that the page found is dropped then, because the same text can come back.
An open never removes a parked layer.
A save removes it when its notes are in `layer.json` and that save wrote another text than the parked one.
Anatomy removes no other file, apart from the kept copies that make room in a full folder.

**A file that cannot be read.**
A file that is too large, that Anatomy may not read, or whose bytes are not text is never replaced.
The board opens without it, and the changes stay on the page.
Each later save looks again, and merges when the file can be read.
The notice names the file, also when it is a parked layer, and it goes when the file can be read and the save worked.

**Something else opens.**
A board leaves the page only when its layer is saved, and this is checked in the same step as the switch.
What the user adds while something opens is saved first, and the layer file is read again after that save.
The same holds when the save ended while the layer file was read.
When the save fails twice, or takes longer than a second, the page asks before it goes on.
A board that the agent writes does not ask, and waits.

**An open editor.**
An editor with nothing typed in it writes nothing.
When another window changed the same words while the user typed, the present layer becomes a kept copy before the user's words replace them.
When another window deleted the item, it stays with the words of the user.

**A version that nobody saved.**
A save of a window explains the layer file that it wrote: what that version lacks was deleted by a user.
A version that no window wrote was put there by something else, such as a checkout of git, a sync service, or a person.
Before the page takes in such a version, the page keeps its own layer as a kept copy and a notice says so, when the version undoes work of the user:
- it lacks or rewords an item of the user (a note, a sticky text, a link label, or an archive entry),
- it moves a card back or drops its place, or it does the same to the size of a card,
- it drops a kept answer,
- or it drops the reviewed state, or holds an older one.

When the copy cannot be written, the notes stay on the page, the page says that it did not save, and it takes the version in after a retry.
A version that only adds items, or only moves cards that the page did not move, makes no copy.

A version is explained in one of three ways:
- It is the version of a text that this page parked or tried to write itself.
- The server names the same line for it as for the version that the page knew (below).
- The save log of the folder holds an unbroken row of saves, from the version that the page knew to the one it found.

The save log is kept for each folder in each browser.
The windows of one browser tell each other every save over a `BroadcastChannel`, with the folder, the version that the save replaced, and the version that it wrote.
A log holds the last 256 saves of a folder, for 16 folders, and counts the saves in all, so a page can say where the log stood.
Each page remembers that place, and reads it before it reads the file.
A save that is read after the file was read costs at most one copy, never a note.
A message may be late, out of order, twice, or lost: the rule says "explained" only for an unbroken row, so every doubt costs one copy and never a note.
A page whose place is older than the log, or whose log was made again, has no row and keeps a copy.
The same text is kept once, so a doubt that comes back does not fill the folder.

Across browsers on one server, the saves of another browser do not reach the log.
The server keeps a line for each folder: a random 128-bit ID that changes when a write finds a file that the server did not write last.
`GET` and `PUT` of `layer.json` tell it in the header `X-Anatomy-Line`.
Two versions with the same line were written by this server in a row, so they are explained.
An older page or server leaves the header out, and the log decides alone.
The line has no meaning outside the server, and it holds no secret: the token, the host, the origin, and the fetch metadata checks of 0008 stay as they were.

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

A merge reads an item that is gone from the file as deleted, when a window or the server line explains the version.
A program that puts an older `layer.json` of the same board back under an open page, such as a checkout of a tracked file, is not explained: the page keeps its own notes as a kept copy first.
A message of the log that is late or lost can cost one more copy.
The log of a folder that the browser picked is named by an ID that the browser keeps with the handle, so two folders of one name have a log each.
A handle that has no ID yet gets one when it is next used.
A save that was lost in one of the gaps above is still not seen.

## Alternatives rejected

- One numbered backup for each save: the folder grows with every save, and nobody can tell which one matters.
- A lock file: a page that dies leaves it behind, and a page that cannot take it cannot save.
- The layer of each board in a file of its own from the start: agents and users know `layer.json`, and an older version of Anatomy would find no notes.
- A question to the user at each conflict: the user did nothing wrong, and a wrong answer loses notes.
- A parked layer removed when its board opens: a window on another board that was closed in between leaves the notes in no file.

## Consequences

- The notes of a board survive any number of board changes, and those of two windows on one folder end in one file.
- A folder can hold kept copies that the user may delete.
  A full folder removes its oldest copies whose values newer copies of the same board hold, so a sync service that puts files back again and again cannot stop the saves.
  The `kept` folder has a `.gitignore` that ignores everything in it.
- The parked file of the board that is open can stay for a while, with the same text as `layer.json`.
- A layer restored from a parked file that is older than the page brings back a note that was deleted, because a loss is worse than a note too many.
- A page can keep a copy that it did not need, when a message of another window is late.
  That costs space and nothing else.
- The rules are in `src/workspace/layerFile.ts` and `src/workspace/saveLog.ts`, with a test for each one, and the merge is in `src/layer/merge.ts`.
