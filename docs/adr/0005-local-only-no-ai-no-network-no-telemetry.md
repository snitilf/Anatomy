# 0005. Local only: no AI calls, no network, no telemetry

Status: accepted

## Context

Users may open private code, and the agent that writes the board is their own and runs outside Anatomy.

## Decision

No request leaves `127.0.0.1`.
The page loads its own files, and it talks only to the bridge of the server that served it (0008).
Anatomy has no AI calls, chat, accounts, telemetry, or cloud storage.
The built page carries a Content Security Policy with `connect-src 'none'`, which only a server with a bridge opens, to itself.
The dev and preview servers listen on `127.0.0.1` only.

## Alternatives

- A built-in model call: it sends project text out and duplicates the agent of the user.
- Opt-in usage data: it is still a network path that a private project must trust.

## Consequences

- A question goes to the agent through `feedback.json`, not to Anatomy.
- A feature that needs the network needs a change to this record first.
