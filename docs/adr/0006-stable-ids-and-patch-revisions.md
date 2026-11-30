# 0006. Stable IDs, and revisions made by patch

Status: accepted

## Context

The user's notes, marks, and places attach to parts and connections of the board.
An agent revises the board many times.
If an agent rewrites the whole file, it can rename an ID, drop a part, or change text it did not mean to touch, and the user's work then points at nothing.

## Decision

- Every part, connection, group, item, and scenario has an `id`.
  An ID has lowercase letters, digits, and single hyphens, at most 64 characters, and is unique on the board.
- An ID never changes, and the board's own `id` is fixed.
  The layer and the feedback refer to things by ID.
- A board has a `revision`, a whole number from 1.
  The agent changes an existing board with `anatomy apply`.
  It takes a short patch that addresses list items by ID, and the tool does these steps:
  - It raises `revision` by one itself.
  - With `--base N`, it refuses a patch made for another revision.
  - It checks the result with the same validation as the app.
  - It writes the board only when the result is valid, and keeps the board before it as `board.prev.json`.
- Answers to the user's feedback go in `responses`, built by the tool from `respond` operations.
  Each answer's `changed` list names the parts and connections it touched.
- `anatomy fmt --fix` repairs a missing or malformed part or connection ID and every reference to it.

## Alternatives

- Let the agent rewrite the whole file and match parts by label.
  A label changes often, and a guess that matches the wrong part moves the user's notes.
- IDs made by the app, such as random ones.
  An agent could not name a part before the app had seen it.

## Consequences

- A small edit is a small patch, and it cannot damage what it does not name.
- The app can show exactly what a revision added, changed, or removed, and it keeps the map still when a card survives.
- An agent that wants a new ID for a part must remove it and add a new one, and the user's notes on the old part become outdated.
- The tool is the one way to raise a revision, so a hand edit needs `fmt --bump`.
