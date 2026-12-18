# 0015. Lessons are removed

Status: accepted. Amends 0003 and 0007.

## Context

A lesson was an interactive teaching figure that was built into the app.
A part named one with its `lesson` field, and the figures came from an imported kit with its own palette.
Nobody used them, and walkthroughs already explain how a project works.
They were about 5,000 lines of code, styles and tests.
Boards that name a lesson exist, and the board schema refuses an unknown field.

## Decision

- The lessons, their figure kit, and every control that opened one are removed.
- The board schema no longer has `lesson` on a part.
  `schemaVersion` stays 1, because every old board stays valid.
- A retired field is not an unknown field.
  `src/board/retiredFields.ts` names each one.
  Anatomy drops it when it reads a board, and warns that it is no longer used.
  `anatomy fmt --fix` removes it from the file.
- Every other unknown field is still a problem.
- The exception that 0007 made for the palette of the lesson kit ends.
  Every color is a token.

## Alternatives

- Keep the field in the schema and ignore it.
  Agents would still read it in the schema and write it.
- Refuse a board that has the field.
  A user's board would stop opening after an update.
- Read every unknown board field with tolerance.
  An agent's typo in a field name would then be dropped without a word.
- Raise `schemaVersion`.
  It would refuse every older board that has no reader of its own, to remove one optional field.

## Consequences

- A layer needs no change: a note points at the board, a part or a connection, never at a lesson.
- A field that is removed later goes into the same list.
