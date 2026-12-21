# 0016. The anatomy command is the one way to open a project

Status: accepted. Amends 0004, 0008, 0011, 0012, and 0013.

## Context

The app could open a project with the folder picker or with the `anatomy` command, and each way had its own folder code and rules.
The command works in every browser.

## Decision

The command is the only way to open a project: the app has no folder picker, no field for a path, and no way to open one file.
A folder has one implementation, which talks to the bridge (0008).
The page opens a folder from a launch ticket (0011), or from a path that the browser remembers.
No board and no note that a browser holds is removed: the start page lists them, with a button that saves each as a file.
The folder handles that the picker stored are no longer read, and they held no notes.

## Alternatives

- Keep both ways: every rule about the folder stays written twice.
- Keep only the picker: Safari and Firefox could not open a project.

## Consequences

- To open a project, the user needs Node.js and the command, or the zip.
- The picker part of 0004, and the choice in 0008 between the picker and the bridge, no longer apply.
- The bridge still takes a path from the page, for a remembered folder, so the checks of 0008 stay.
- A file that **Download** saved cannot be opened in the app.
  Its notes go back by hand, as `docs/command.md` says.
