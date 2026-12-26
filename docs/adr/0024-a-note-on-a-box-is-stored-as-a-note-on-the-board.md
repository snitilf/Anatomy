# 0024. The user writes notes on a box, and a file stores each as a note on the board

Status: accepted. Amends 0017.

## Context

A box of the map has a page, and the user has things to say about the box as a whole.
A new kind of note target in `layer.json` costs the user their work in every older Anatomy, for the same reason as a new kind of mark (0023): it refuses the file, opens the board with no notes, and the next save replaces the file.

## Decision

The page of a box has the note field and the notes of the box, as the page of a part has.
The agent reads such a note as an item about a `group`, with its ID and label.

In the file, the note is a note on the board, and its `targetFingerprint` is the fingerprint of the board.
The ID of the box and the fingerprint of the box are in the top-level field `groupNotes`, by the ID of the note.
The fingerprint of the box covers its name, its description, and the IDs of its parts.
Only the page holds a note on a box as a kind of its own, and `src/layer/stored.ts` turns one into the other.

## Alternatives

- A new type of target, or a new field in a note: an older Anatomy refuses the file.
- Version 4 of the format: an older Anatomy refuses the file.
- No field beside the note, with the box named in the words: nothing leads from the note to the box, and the agent has to guess it.

## Consequences

- An older Anatomy shows the note as a note on the board, keeps the words, and leaves `groupNotes` out when it saves.
  Back in this version it stays a note on the board, and it counts as changed since it was sent.
- A box that leaves the board takes its notes off the map, and the user attaches them to something else, as for a part.
- A box with no parts has no page, so its notes are read in Notes only.
