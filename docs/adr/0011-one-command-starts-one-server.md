# 0011. One command starts one server

Status: accepted. Extends 0008. Amended by 0016.

## Context

A user started a server by hand, kept its terminal open, opened the page, and picked the project folder.
The command `anatomy` does this in one step: in a project folder it starts a server when none runs, opens the browser on that folder, and gives the terminal back.
To do that, a program outside the server must find it, give it a folder, and stop it.

The browser store belongs to one origin.
A second port is a second store, and to the user it looks like lost work.

## Decision

One server serves every project, on `127.0.0.1:4173`, and the port never changes by itself.

The server has an app data folder, with mode 0700 and a place for each system (`scripts/release/home.mjs`).
It holds the state of the server, the launch tickets, and the error log of a background server.
It holds no work of the user.

**The state file** is `server.json`, with mode 0600.
It names the port, the process, the version, the instance, the stop key, and whether the server runs in the background.
A reader ignores a state file that another user owns, that another user can read or write, that is a link, or that names a process that is gone.
Every answer of the server carries `X-Anatomy-Instance`.
A launcher compares it with the state file, so another program on the port, or an older server, is not taken for this one.
A server in a terminal on another port does not replace the state of a running server.

**The launch ticket** carries a folder from the command to the page.
The command writes `tickets/<32 hex>.json` with the path and the time.
The page gets the ID in the part of the address after `#`, which a browser never sends to a server, and claims it through the bridge.
The server renames the file before it reads it, so a ticket works once.
It accepts only a plain file of this user with one link, under 4 KB, and at most 5 minutes old by the time in the file.
A clock that went back by up to 5 seconds does not refuse it.
The ticket folder must belong to this user and must not be writable by anyone else.

The ticket guards against another site that asks the bridge to open a folder.
It does not guard against the page: the page may already open any path that the user types (0008).

**The stop request** is `POST /__anatomy/stop` with the stop key, which is 128 random bits and is only in the state file.
A request with an `Origin` or a `Sec-Fetch-Site` header is refused, because no browser has a reason to send it.
A server in a terminal refuses it too: the person in that terminal stops it.
The server removes its state and frees its port before it answers, so a new server can start at once.
A bridge request that already runs may finish, for 3 seconds at most, also when its client is gone, so a stop does not cut off a save.
A termination signal to a background server takes the same way.

**The idle stop** is for a background server only.
A timer ticks every 30 seconds, and 10 ticks in a row with no request, and with none that runs, stop the server.
Ticks count awake time, so a computer that wakes does not stop the server at once.

`node serve.mjs` in a terminal runs until Ctrl+C, as before.
It also runs when the app data folder cannot be made, and when only `bridge.mjs` is beside it.
It then has no state file and takes no ticket.

## Alternatives rejected

- A server for each project, each on its own port: each port is another browser store.
- The folder in the query part of the address: it reaches the server, its logs, and a `Referer`, and any site could link to it.
- An endpoint that takes a path from the command: it needs a second secret with the same power, and it accepts paths over the network.
- A process ID alone to stop the server: the number may belong to another program later, and a signal cannot be refused by a server in a terminal.
- A login item or a system service: an install step that stays when Anatomy is deleted.

## Consequences

- The rules of 0008 hold: the stop request is the only new endpoint outside the bridge, and it reads no file that a request names.
- Any program of the same user can read the stop key and write a ticket. It can also read the project itself, so this is not a boundary.
- Windows has no owner and no mode bits that Node can check, so the owner check and the mode checks are skipped there. The profile folder of the user is the protection.
- A server that crashed leaves its state file behind. The next reader sees that its process is gone.
- A tab that the browser froze for more than 5 minutes may lose a background server. Running the command again brings it back.
