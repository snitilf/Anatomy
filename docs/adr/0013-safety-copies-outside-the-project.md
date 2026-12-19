# 0013. Safety copies outside the project are copies only

Status: accepted. Amends 0004, 0008 and 0011. Amended by 0016.

## Context

The user's notes are in `.anatomy/layer.json`, in the project folder (0004).
Git ignores that file, so `git clean -fdx` deletes it, and no history brings it back.
A clone or a worktree of the same project starts without notes.
The server that writes the file can keep a second copy in a place that git does not know.

## Decision

The local server keeps safety copies of the layers it writes, in the app data folder (0011).
They are copies only.
The layer in the project stays the one place of the work, and nothing needs a copy to open a board.
A copy comes back only by a merge into the open layer, never by replacing a file.

**What is kept.**
After each write of `layer.json` or of a parked layer through the bridge, the server writes the same bytes to the copies.
It reads the board ID from the text, and nothing else but the IDs of the user's items.
A text with no valid board ID is not copied.
The copy holds all of the user's notes, questions, marks and proposals, in plain text.

**Where.**
`copies/<board ID>/` in the app data folder holds three kinds of files for each project folder:

| File | Content |
| --- | --- |
| `<key>.latest.json` | The last layer that was written. |
| `<key>.<number>.<time>.json` | A dated copy: a layer that was the latest one before. The time is the time of its save. |
| `<key>.folder.json` | The path of the project folder. |

The key is the first 16 hex characters of the SHA-256 of the real path of the folder.
The board ID comes first, because a clone or a worktree has the same board and another path.
Every file has mode 0600 in folders of mode 0700, and is written whole or not at all.
A folder in place of one of these files is moved aside and stays there under a name that ends with `.aside`.
A link, a file of another user, and a file or a folder that another user can write to are not read.

**How long.**
When a save replaces the latest copy, that copy becomes a dated one if none was kept in the last 10 minutes.
It always becomes a dated one when the new layer no longer holds an item that it holds: a note, a link, a mark, a proposal, a reconnect or an archive entry.
So the notes are still on disk when another program puts an older `layer.json` under an open page.
A layer that cannot be read for this comparison counts as one that drops items, and so does one over 8 MB, which is not read because a hostile text of that size takes much memory.
Only IDs are compared, so a save that only changes words waits for the 10 minutes, and typing makes no flood of dated copies.
A save also names the version of the file that it replaces in the project.
When that is not the last copy, another program put it there, such as a checkout of git, a sync service, or a clean.
Then the last copy becomes a dated copy at once, with no spacing, because it holds what the windows wrote and the file in the project no longer does.
So the words that a rollback replaced stay on disk in a copy.
The same holds when the file is gone.
30 dated copies of a board and folder stay.
When there are more, the copy that loses the least goes: the one with the fewest item IDs that no other copy of this board and folder holds, dated or latest.
Of several with as few, the one whose two neighbours are closest in saved time goes, and then the oldest.
The neighbours are those in the order in which the copies were kept.
The newest dated copy never goes, and the oldest goes only when no other one loses as little.
An empty copy goes before all others.
A copy that cannot be read goes after those that lose nothing and before one that holds an item of its own.
So the last copy of many notes stays longer than the last copy of one undone drawing.
The items are counted only when a copy must go, in a turn after the save and its copy.
A copy that comes meanwhile waits for the reading of one file, and the thinning goes on after it.
Only above 60 dated copies, it waits for the whole thinning.
A layer with more than 10,000 items, or with an ID of more than 64 characters, counts as one that cannot be read, here and in the list.
Before a copy is removed, the server looks again at the names of the copies, and removes nothing when one came or went.

Copies of a folder that is gone stay too.

**A save does not depend on a copy.**
The answer to a save goes out before its copy is made.
A copy that fails changes no answer and no file of the project, and the first failure of a server run is written to `server.log`.
Copies are made one after the other.
A server that stops waits for a copy as it waits for a save, within the same limit of 3 seconds.

**What the page can read.**
Two requests of the bridge, with every check of 0008, list the copies and read one.
The list holds up to 5 copies of the opened folder, newest first, and the newest one of each other folder.
Each one has its number of items: the different IDs of notes, links, marks, proposals, reconnects and archive entries.
Of the 5, one is the copy with the most items, because a note written after a loss must not hide the copy from before it.
A copy that cannot be read, is over 8 MB or holds no item is not offered, and a layer that holds only card positions holds no item.
The page writes an empty layer when a board opens, and those would fill the list.

Both need an opened folder, and the board ID that `board.json` in that folder holds at that moment.
The page never writes `board.json`, so it cannot choose a board, and no request lists every board.
The list holds the paths of the other folders that had this board.
The page shows them to the user, who then knows whose notes are offered.

## How to delete the copies

Close the Anatomy tabs and run `anatomy stop`, or stop the server in its terminal.
Delete the folder `copies` in the app data folder, or one folder of a board in it.
The place of the app data folder is in [the command](../command.md#the-app-data-folder).
Nothing in a project is lost.
The next save makes a new copy, and there is no setting that turns the copies off.

## Alternatives rejected

- A database of all work: the files in the project are the truth, and a second truth can disagree with the first.
- Copies in the project, in `kept/`: `git clean -fdx` deletes them too.
- Copies keyed by folder only: a worktree would not find the notes of the first checkout.
- A copy before the answer to a save: a slow or full disk of the app data folder would hold up the save.
- Putting a copy back as the file: it would replace the notes that are there.

## Consequences

- The sentence of 0011 that the app data folder holds no work of the user no longer holds. It holds copies of it.
- Notes of a confidential project are also in the app data folder, and in a backup of it. Deleting the project does not delete them.
- Any program of the same user can read and change the copies. It can also read and change the project itself, so this is not a boundary. The text of a copy is checked like any layer file before it is used.
- A cloned project that has the board ID of another project of the user is offered the notes of that one. The path is shown, and nothing is copied until the user says so.
- A folder that the picker of the browser opened has no copies, because the server never sees it. The command always uses the bridge.
- The development server and the preview server keep no copies, also with `ANATOMY_HOME`.
- One folder with two real paths, such as a firmlink of macOS or a mount, counts as two folders. A folder that moved counts as a new one.
- When each of the 30 dated copies holds more items of its own than the copy from before a loss, that one goes. A copy with one lost note can go when 30 others hold more.
- Only IDs are counted, so of copies with the same items and other words, some go by time.
- A crash or a stop between a save and its copy leaves the copy one save behind. The save itself is in the project.
- One board in one folder takes 31 times the size of its layer at most, and for a moment up to 62 times, and the number of boards and folders has no limit.
- With two servers on one app data folder, the keep of a copy can fail or miss a text, but never a save. One machine has one server (0011).
- A project whose board is `other` can park a layer of `shop`. Its path is then listed for `shop`.
