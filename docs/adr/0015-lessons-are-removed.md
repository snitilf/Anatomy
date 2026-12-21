# 0015. Lessons are removed

Status: accepted. Amends 0003 and 0007.

## Context

A lesson was an interactive figure, named by the `lesson` field of a part.
Nobody used them, walkthroughs already explain a project, and boards that name a lesson exist.

## Decision

The lessons, their kit, and every control that opened one are removed, and with them the exception that 0007 made for their palette.
The schema no longer has `lesson`, and `schemaVersion` stays 1, because every old board stays valid.
A retired field is not an unknown field: `src/board/retiredFields.ts` names each one, Anatomy drops it and warns, and `anatomy fmt --fix` removes it.
Every other unknown field is still a problem.

## Alternatives

- Keep the field and ignore it: agents would still write it.
- Refuse a board that has it: a board of a user would stop opening after an update.
- Raise `schemaVersion`: it would refuse every older board to remove one optional field.

## Consequences

- A layer needs no change, and a field that is removed later goes into the same list.
