# 0008. A loopback bridge opens folders where the browser has no picker

Status: accepted. Amends 0004 and 0005. Amended by 0013 and 0016.

## Context

Only browsers with the File System Access API could open a project folder, and Anatomy is always served by a small server on the computer of the user.

## Decision

The local server has a bridge (`/__anatomy/bridge`) that reads and writes the `.anatomy` folder of a project that the user names by its path.
The app chooses by feature and never by browser name.
The bridge answers only the page it served: a token per server run, a check of `Host` and `Origin`, and no cross-origin headers.
The built page allows no connection at all, and only a server with a bridge lets it connect, and only to that server.
To read or write a file, the page sends a root id and a name from a fixed list, never a path, so no request reaches a file outside `.anatomy`.
The guide topics and the files in `kept/` (0012) are not on that list, and their names must match a fixed pattern.
The app never writes the board through the bridge.

## Alternatives rejected

- An upload of the folder: a copy at one moment, with no writing and no watching.
- The private file system of the browser: the agent cannot reach it.
- A browser extension or a desktop wrapper: an install step and a second product to keep safe.
- Choosing by browser name: wrong the day a browser adds or removes the picker.

## Consequences

- "No network" (0005) now reads: no request leaves `127.0.0.1`.
- The bridge is the only code that turns a typed path into file access, so its tests are a release gate.
