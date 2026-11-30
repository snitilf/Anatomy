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
  - It refuses a patch made for another revision, with `--base N`.
  - It checks the result with the same validation as the app.
  - It writes the board only when the result is valid, and keeps the board before it as `board.prev.json`.
- Answers to the user's feedback go in `responses`, built by the tool, and the board's `changed` list names what the answer touched.
- `anatomy fmt --fix` repairs a missing or malformed ID and every reference to it.

## Consequences

- A small edit is a small patch, and it cannot damage what it does not name.
- The app can show exactly what a revision added, changed, or removed, and it keeps the map still when a card survives.
- An agent that wants to rename a part must remove it and add a new one, and the user's notes on the old part become outdated.
- The tool is the one way to raise a revision, so a hand edit needs `fmt --bump`.
