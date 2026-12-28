# 0011. One command starts one server

Status: accepted. Extends 0008. Amended by 0013 and 0016.

## Context

The command `anatomy` starts a server when none runs, opens the browser on the project folder, and gives the terminal back.
A program outside the server must find it, give it a folder, and stop it.
A second port is a second browser store, which looks like lost work.

## Decision

One server serves every project, on `127.0.0.1:4173`, and the port never changes by itself.
It has an app data folder (`scripts/release/home.mjs`) for its state, the launch tickets, and an error log.
It holds no work of the user.

- `server.json` names the port, the process, the instance, and the stop key.
  Every answer carries `X-Anatomy-Instance`, so another program on the port, or an older server, is not taken for this one.
- A launch ticket carries a folder from the command to the page.
  The page gets its ID after the `#` of the address, which a browser never sends to a server.
  A ticket works once and lives a few minutes.
  It guards against another site that asks the bridge to open a folder, not against the page (0008).
- The stop request is `POST /__anatomy/stop` with the stop key.
  A request with an `Origin` or `Sec-Fetch-Site` header is refused, because no browser has a reason to send it.
  A server in a terminal refuses it: the person there stops it.
  A running request may finish for 3 seconds, so a stop does not cut off a save.
- A background server also stops after about 5 quiet minutes.

`scripts/lifecycle.test.ts` and `scripts/launch.test.ts` hold the rules of the files, tickets, and timers.

## Alternatives rejected

- A server for each project: each port is another browser store.
- The folder in the query of the address: it reaches logs and a `Referer`, and any site could link to it.
- An endpoint that takes a path from the command: it needs a second secret with the same power.
- A login item or a system service: an install step that stays when Anatomy is deleted.

## Consequences

- Any program of the same user can read the stop key and write a ticket, but it can also read the project, so this is not a boundary.
- Windows has no owner or mode bits that Node can check, so those checks are skipped there.
- A tab that the browser froze for more than 5 minutes may lose a background server.
  Running the command again brings it back.
