# 0017. The user adds drawings, arrows, and notes, and an older Anatomy keeps them

Status: accepted

## Context

The user could add rectangles, arrows, text, sticky notes, links, and own parts, but the user draws to point things out to the agent, and a note can say the rest.
A new kind of mark or of note target in `layer.json` costs the user their work in every older Anatomy of the same format version: it refuses the file, opens the board with no notes, and the next save replaces the file.

## Decision

The tools are Select, Hand, Pen, and Arrow, and there is no other way to make or change a thing on the map.
The pen tidies a line that is clearly an arrow, a rectangle, or a circle, by geometry only, and the first undo gives the drawn line back.
An end of an arrow sticks to the part or the group that it points at and follows it.

A note can be on the board, a part, a connection, a group, or one step of a walkthrough.
A step has no ID, so the note keeps the walkthrough ID, the caption, and what the step lights.
A reworded step is found where it stood when the walkthrough has as many steps and that step lights the same.
Otherwise the note needs relinking, so it never moves to another step unseen.
Words that are not saved are a draft: not sent, not counted, and not in `layer.json`.
Each draft is an entry in browser storage, kept by folder and board, so two windows do not replace each other's lists.

### In the file

The layer format is version 3.
Anatomy upgrades a version 2 layer on reading: a rectangle or an arrow becomes a pen drawing, and a text, sticky note, link, own part, or moved connection end becomes a note with the same words.
The old file is kept as a copy before the first save (0012, 0013).

Version 3 never gets a new kind of mark or a new type of note target.
What a new one needs goes beside the list, in a field of its own, and only `src/layer/stored.ts` turns one form into the other.

- An arrow is a mark of the kind `stroke`, and what its ends stick to is in `arrows`, by the ID of the mark.
- A note on a box is a note on the board, and the ID and fingerprint of the box are in `groupNotes`, by the ID of the note.

## Alternatives

- Drop the old kinds on reading: the work of the user would be lost.
- A new kind, a new field in a mark or a note, or a new format version for arrows and box notes: an older Anatomy refuses the file.
- An arrow as only a line, with its ends found again by geometry: an end is lost when its part has moved away.
- An ID for each step in the board format: every older board has none.
- Drafts in `layer.json`: each key press would be a change to save and merge.

## Consequences

- An Anatomy from before version 3 cannot read the layer.
  It keeps the file as a copy and says so.
- An Anatomy from before arrows or notes on a box shows a pen drawing and a note on the board, keeps the words, and leaves `arrows` and `groupNotes` out when it saves.
- The rules for kept copies still count links, proposals, and moved ends, because copies of version 2 exist.
