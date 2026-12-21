# 0005. Local only: no AI calls, no network, no telemetry

Status: accepted. Amended by 0008.

## Context

Users may open private code, and the agent that writes the board is their own and runs outside Anatomy.

## Decision

Anatomy makes no network request after the page loads, except for its own files from the same origin.
It has no AI calls, chat, accounts, telemetry, or cloud storage.
The built app carries a Content Security Policy with `connect-src 'none'`, and the dev and preview servers listen on `127.0.0.1` only.

## Alternatives

- A built-in model call: it sends project text out and duplicates the agent of the user.
- Opt-in usage data: it is still a network path that a private project must trust.

## Consequences

- A question goes to the agent through `feedback.json`, not to Anatomy.
- A feature that needs the network needs a new decision that replaces this one.
