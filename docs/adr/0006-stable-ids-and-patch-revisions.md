# 0006. Stable IDs, and revisions made by patch

Status: accepted

## Context

Notes, marks, and places attach to parts and connections by ID.
If an agent rewrites the file and renames an ID, the work of the user points at nothing.

## Decision

Every part, connection, group, item, and scenario has an `id` that never changes.
An agent changes a board with `anatomy apply` and a short patch that addresses list items by ID.
The tool raises `revision` itself and writes only a valid board.

## Alternatives

- Rewrite the file and match parts by label: a wrong match moves the notes of the user.
- IDs made by the app: an agent could not name a part before the app had seen it.

## Consequences

- A small edit cannot damage what it does not name.
- A part that needs a new ID is removed and added, and the notes on the old part become outdated.
