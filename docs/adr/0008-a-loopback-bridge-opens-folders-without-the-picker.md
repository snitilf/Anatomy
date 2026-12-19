# 0008. A loopback bridge opens folders where the browser has no picker

Status: accepted. Amends 0004 and 0005. Amended by 0016.

## Context

Only browsers with the File System Access API could open a project folder.
In the others the user could open one board file: nothing was watched and nothing was saved to the project.
Anatomy is always served by a small server on the user's own computer.

## Decision

The local server has a bridge: endpoints under `/__anatomy/bridge` that read and write the `.anatomy` folder of a project the user names by its path.
The app chooses by feature and never by browser name: the picker when it exists, else the bridge when the page was served with one, else a single file.
The bridge answers only the page it served: a token per server run, a check of `Host` and `Origin`, and no cross-origin headers.
The page sends a root id and a name from a fixed list, never a path, so no request can reach a file outside `.anatomy`.
The app never writes the board through the bridge.
The built page keeps `connect-src 'none'`; only a server with a bridge sends `connect-src 'self'`.

## Consequences

- Every browser can open a folder when Anatomy runs on the user's computer.
- "No network" (0005) now reads: no request leaves `127.0.0.1`. The page may call the server that served it, and nothing else.
- The hosted copy has no bridge. There a browser with no picker opens a single file.
- The release folder has two server files, `serve.mjs` and `bridge.mjs`.
- A page from an earlier server run reads its own page again to get the new token. The server and its checks do not change.
- A write can name the version it replaces, and one server process runs all writes of one file in one queue, so two pages of that server cannot replace each other's work unseen.
- The bridge is the only code that turns a typed path into file access, so its tests are a release gate.

## Alternatives rejected

- An upload of the folder (`webkitdirectory`): a copy at one moment, with no writing and no watching.
- The private file system of the browser (OPFS): it is not the project folder, so the agent cannot reach it.
- A browser extension or a desktop wrapper: an install step and a second product to keep safe.
- Choosing by browser name: wrong the day a browser adds or removes the picker, and wrong for a browser that hides its name.
