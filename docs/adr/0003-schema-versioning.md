# 0003. Versioned formats, with the schema as the single source

Status: accepted. Amended by 0015 and 0017.

## Context

Boards and layers outlive the app version that wrote them, and a second hand-written description of the format would drift.

## Decision

Each format carries a version, and a board with another version is rejected.
The Zod schemas are the source, and `npm run schema` writes the JSON Schema from them.
The board schema is strict: an unknown field is a problem.
The layer is read with tolerance: an older layer is upgraded, and a new top-level field from a later version is left out after the whole file is kept as a copy.

## Alternatives

- A hand-written JSON Schema: it drifts from the app.
- Tolerant reading of board fields: a typo of an agent would be dropped without a word.

## Consequences

- A change to the board format needs a new `schemaVersion` and a reader for the old one, or it must keep old files valid.
