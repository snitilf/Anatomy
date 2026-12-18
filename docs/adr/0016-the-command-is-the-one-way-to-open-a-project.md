# 0016. The anatomy command is the one way to open a project

Status: accepted. Amends 0004, 0008, 0011, 0012, and 0013.

## Context

The app could open a project in two ways: the folder picker of the browser, and the `anatomy` command with its local server.
Each way had its own implementation of a folder, its own rules for kept copies, and its own permission states and failure texts.
A browser without the picker could also open one board file, which was not watched and was saved only in that browser.
The command works in every browser, and it is the way that the docs give first.

## Decision

- The command `anatomy` is the only way to open a project.
  The app has no folder picker, no field for a path, and no way to open one file.
- A folder has one implementation, which talks to the bridge of 0008.
- The page opens a folder from a launch ticket (0011), or from a path that the browser remembers from an earlier ticket.
- The hosted copy and every page without a bridge show the built-in examples.
- This change removes and rewrites no board and no note that a browser holds.
  Boards in the browser store stay, and the start page lists them, with a button that saves each one and its notes as a file.
- The app no longer reads the folder handles that the picker stored.
  A later open replaces the handle of the last folder, and can push an old one off the list of recent folders.
  The handles held no notes: the notes of a picked folder are in its `.anatomy/layer.json`, which the command reads.

## Alternatives

- Keep both ways.
  Every rule about the folder stays written twice, and each fix has to be made and tested twice.
- Keep only the picker.
  Safari and Firefox could not open a project.
- Keep the single file.
  It is a second kind of board that the agent cannot update.

## Consequences

- To open a project, the user needs Node.js and the command, or the zip.
- The bridge still takes a path from the page, for a remembered folder, so the checks of 0008 stay.
- The part of 0004 about the File System Access API, and the choice that 0008 makes between the picker and the bridge, no longer apply.
- The gaps that 0012 lists for the picker are gone with it.
  The rule that makes room among kept copies now has one reader of the time of a copy, the bridge.
- Every folder that is open gets safety copies (0013).
- A file that **Download** saved cannot be opened in the app.
  Its notes go back into a project by hand, as `docs/command.md` says.
