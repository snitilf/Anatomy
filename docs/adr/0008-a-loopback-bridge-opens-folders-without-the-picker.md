# 0008. The command and a loopback bridge open a project

Status: accepted

## Context

The agent has to reach the board, and the work of the user has to survive a reload.
Only some browsers can open a folder and write to it, and two ways to open a project meant that every rule about the folder was written twice.

## Decision

There are two places for work, and no third.
A project folder: Anatomy reads `.anatomy/board.json`, watches it for a new revision, and writes only inside `.anatomy/`.
This browser: the board and its layer go in IndexedDB.
The safety copies in the app data folder (0013) are not a third place: they are copies only.
A save never blocks editing, and a failed save keeps the work in memory and offers an export.

The `anatomy` command is the only way to open a project: the app has no folder picker, no field for a path, and no way to open one file.
The local server has a bridge (`/__anatomy/bridge`) that reads and writes the `.anatomy` folder.
The page opens a folder from a launch ticket (0011), or from a path that the browser remembers.

- The bridge answers only the page it served: a token per server run, a check of `Host` and `Origin`, and no cross-origin headers.
- To read or write a file, the page sends a root ID and a name, never a path, so no request reaches a file outside `.anatomy`.
  The names are a fixed list, and the guide topics and the files in `kept/` (0012) must match a fixed pattern.
- The app never writes the board through the bridge.
- The app chooses by feature and never by browser name.

## Alternatives rejected

- The folder picker of the browser: Safari and Firefox have none, and both ways would need their own rules.
- An upload of the folder: a copy at one moment, with no writing and no watching.
- The private file system of the browser: the agent cannot reach it.
- A browser extension or a desktop wrapper: an install step and a second product to keep safe.

## Consequences

- To open a project, the user needs Node.js and the command, or the zip.
- The bridge is the only code that turns a typed path into file access, so its tests are a release gate.
- The layer and the feedback are personal and belong in the `.gitignore` of the project.
- A file that **Download** saved cannot be opened in the app.
  Its notes go back by hand, as [the command](../command.md#if-your-notes-are-gone) says.
