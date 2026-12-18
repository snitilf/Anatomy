# 0003. Versioned formats, with the schema as the single source

Status: accepted. Amended by 0015.

## Context

Boards and layers are files that outlive the app version that wrote them.
Agents write boards from a description, so the description must match what the app accepts.
A second hand-written description of the format would drift from the code.

## Decision

Each file format names itself and carries a version.

- A board has `format: "anatomy-board"` and `schemaVersion` (`BOARD_FORMAT` and `SCHEMA_VERSION` in `src/board/schema.ts`, now 1).
  A board with another version is rejected with a message that names both versions.
- A user layer has `format: "anatomy-layer"` and `schemaVersion` (`LAYER_FORMAT` and `LAYER_VERSION` in `src/layer/model.ts`, now 3).
  `readLayer` in `src/layer/upgrade.ts` also reads a version 1 overlay (`anatomy-overlay`) and upgrades it.
  The upgrade drops positions that equal where the layout puts the card, because version 1 saved every position, moved or not.
  It reads a version 2 layer the same way (0016).
- The Zod schemas are the source of truth.
  `npm run schema` writes `schema/board.v1.schema.json` and `schema/board.v1.fields.txt` from the board schema.
  CI runs it and fails when the files change.
- The board schema is strict: an unknown field is a problem.
  The layer is read with tolerance: a field from a later version is left out, the whole file is kept once as `layer.backup.json`, and a notice says so.

## Alternatives

- A hand-written JSON Schema beside the code.
  It drifts from what the app accepts.
- Read unknown board fields with tolerance, like the layer.
  An agent's typo in a field name would then be dropped without a word.

## Consequences

- A board and its JSON Schema cannot disagree.
- A change to the board format needs a new `schemaVersion` and a reader for the old one, or it must keep the old files valid.
- User work is never discarded because a file came from a newer version of the app.
- The JSON Schema checks shapes and limits only.
  Rules such as unique IDs and valid references live in `src/board/validate.ts`.
