# 0005. Local only: no AI calls, no network, no telemetry

Status: accepted. Amended by 0008.

## Context

Anatomy shows what an agent knows about a project, and users may open private code.
A tool that explains a private project must not send it anywhere.
The agent that writes the board is the user's own, and it runs outside Anatomy.

## Decision

Anatomy is a static browser app with no server code.

- It makes no network request after the page loads, except for its own files from the same origin.
- It has no built-in AI calls, chat, API keys, accounts, telemetry, or cloud storage, and it runs no automation.
- The built app carries a Content Security Policy with `connect-src 'none'` and `script-src 'self'` (`scripts/lib/csp.ts`).
  The browser tests fail on any `securitypolicyviolation` event.
- The dev server and the preview server listen on `127.0.0.1` only (`vite.config.ts`).
- Fonts are bundled with the app.
- The `anatomy` tool imports only `node:fs`, `node:path`, and `node:url`.

## Alternatives

- A built-in model call to answer questions on the map.
  It needs an API key, sends project text out, and duplicates the agent the user already has.
- Opt-in usage data.
  Even opt-in, it is a network path that a private project must trust.

## Consequences

- A user can open a private project without a review of where its data goes.
- Anatomy cannot answer a question itself.
  A question goes to the user's agent through `feedback.json`.
- There is no usage data, so decisions about the product rest on direct feedback.
- A feature that needs the network is out of scope.
  Adding one needs a new decision that replaces this one.
